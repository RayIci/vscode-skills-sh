import { Checkbox } from "@base-ui/react/checkbox";
import { Check, ChevronRight, Search, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogSearch, CatalogSkill } from "../host/catalog";
import type { SavedState } from "../host/saved";
import type { InstalledSkill, InstallOutcome, Scope, SkillRef } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { matchesInstalledSkill, MAX_INSTALL_SKILLS, sanitizeInstallName } from "../shared/skill-identity";
import { request } from "./bridge";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { countLabel, EmptyState, GitHubStarCount, messageFor, Notice } from "./feedback";
import { InstalledInspector } from "./InstalledInspector";
import { SkillReview, type SkillView } from "./SkillReview";
import { skillKey, type SkillSelection } from "./skill-types";
import { pollMissingMetric, useVisibleMetrics } from "./use-visible-metrics";
import "./discover.css";

interface RepositoryResults {
  repository: { sourceId: string; source: string };
  repositoryUrl?: string;
  skills: SkillSelection[];
}

interface Props {
  active: boolean;
  origin?: { label: string; onBack(): void };
  query: string;
  onQuery(value: string): void;
  folders: FolderInfo[];
  folder?: FolderInfo;
  trusted: boolean;
  externalSkill?: SkillSelection;
  discoverRequest?: { mode: "catalog" | "repository" };
  hostReady: boolean;
  inventoryEpoch: number;
  onInstall(skills: SkillSelection[], onOutcomes?: (outcomes: InstallOutcome[]) => void, fallbackFocus?: () => HTMLElement | null): void;
  onManageInstalled(item: InstalledSkill): void;
}

const scopeKey = (scope: Scope) => scope.kind === "global" ? "global" : scope.folderUri;
const installedOutcome = ({ status }: InstallOutcome) => status === "installed" || status === "skipped";
const selectionKey = ({ sourceId, name, ref, path }: SkillRef) => JSON.stringify([sourceId, name, ref, path]);

export function Discover({ active, origin, query, onQuery, folders, folder, trusted, externalSkill, discoverRequest,
  hostReady, inventoryEpoch, onInstall, onManageInstalled }: Props) {
  const [items, setItems] = useState<SkillSelection[]>([]);
  const [repositoryStars, setRepositoryStars] = useState<Record<string, number | null>>({});
  const [selected, setSelected] = useState<SkillSelection>();
  const [detail, setDetail] = useState(false);
  const [view, setView] = useState<SkillView>("summary");
  const [mode, setMode] = useState<"catalog" | "repository">("catalog");
  const [repositoryText, setRepositoryText] = useState("");
  const [repository, setRepository] = useState<RepositoryResults>();
  const [repoBusy, setRepoBusy] = useState(false);
  const [savingRepo, setSavingRepo] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [error, setError] = useState("");
  const [repoError, setRepoError] = useState("");
  const [saved, setSaved] = useState(false);
  const [selection, setSelection] = useState<SkillSelection[]>([]);
  const [inventory, setInventory] = useState<Record<string, InstalledSkill[]>>({});
  const [viewSource, setViewSource] = useState(false);
  const [copyKey, setCopyKey] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [savedState, setSavedState] = useState<SavedState>();
  const [savedError, setSavedError] = useState("");
  const [savedRefresh, setSavedRefresh] = useState(0);
  const savedRead = useRef<AbortController | null>(null);
  const favoriteKeys = useMemo(() => new Set(savedState?.favorites.map(skillKey)), [savedState]);
  const pendingRepository = useRef<AbortController | null>(null);
  const repoInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const addRepositoryButton = useRef<HTMLButtonElement>(null);
  const resultsList = useRef<HTMLUListElement>(null);
  const compactBack = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const discoverSection = useRef<HTMLElement>(null);
  const discoverBody = useRef<HTMLDivElement>(null);
  const resultsPosition = useRef({ scroll: 0, bodyScroll: 0, listScroll: 0, key: "" });
  const rowsRevision = useMemo(() => JSON.stringify(items.map((item) => item.catalog?.id)), [items]);
  const stars = useVisibleMetrics(resultsList, active && mode === "catalog" && view === "summary" && status === "ready",
    rowsRevision, (source, signal) => request<number | null>("metadata", { sourceOnly: source }, signal),
    (value) => value === null, null);
  const repositorySource = repository?.repository.sourceId;
  const repositoryOnGitHub = repository?.repository.source.startsWith("https://github.com/");
  const folderUris = useMemo(() => trusted ? folders.map(({ uri }) => uri) : [], [folders, trusted]);
  const installed = useMemo(() => {
    const preferred = folder && folderUris.includes(folder.uri) ? [folder.uri] : [];
    return [...preferred, "global", ...folderUris.filter((uri) => uri !== folder?.uri)]
      .flatMap((key) => inventory[key] ?? []);
  }, [folder, folderUris, inventory]);

  useEffect(() => {
    if (!active || !hostReady) return;
    const controller = new AbortController();
    const scopes: Scope[] = [{ kind: "global" }, ...folderUris.map((folderUri): Scope => ({ kind: "workspace", folderUri }))];
    for (const scope of scopes) {
      void request<InstalledSkill[]>("inventory", { scope }, controller.signal).then(
        (items) => {
          if (!controller.signal.aborted) setInventory((old) => ({ ...old, [scopeKey(scope)]: items }));
        },
        () => {
          if (controller.signal.aborted) return;
          setInventory((old) => ({ ...old, [scopeKey(scope)]: [] }));
        },
      );
    }
    return () => controller.abort();
  }, [active, hostReady, inventoryEpoch, folderUris]);

  useEffect(() => {
    if (!active || mode !== "repository" || view !== "summary" || !repositorySource) return;
    const controller = new AbortController();
    pollMissingMetric(controller.signal,
      () => request<number | null>("metadata", { sourceOnly: repositorySource }, controller.signal),
      (count) => setRepositoryStars((current) => ({ ...current, [repositorySource]: count })),
      (count) => count === null && !!repositoryOnGitHub, null);
    return () => controller.abort();
  }, [active, mode, view, repositorySource, repositoryOnGitHub]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    savedRead.current = controller;
    setSavedError("");
    void request<SavedState>("readSaved", undefined, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setSavedState(data); },
      (failure) => { if (!controller.signal.aborted) setSavedError(messageFor(failure)); },
    );
    return () => controller.abort();
  }, [active, savedRefresh]);

  useEffect(() => {
    if (!externalSkill) return;
    pendingRepository.current?.abort();
    setRepoBusy(false);
    setSelected(externalSkill);
    setDetail(true);
    setMode("catalog");
    setView("files");
    setViewSource(!!externalSkill.viewSource);
    setCopyKey(undefined);
  }, [externalSkill]);

  useEffect(() => {
    if (!discoverRequest) return;
    pendingRepository.current?.abort();
    setRepoBusy(false);
    setMode(discoverRequest.mode);
    setRepository(undefined);
    setRepositoryText("");
    setRepoError("");
    setDetail(false);
    setSelected(undefined);
    setView("summary");
    setViewSource(false);
    setCopyKey(undefined);
  }, [discoverRequest]);

  useEffect(() => {
    if (mode === "repository" && !repository && view === "summary" && !detail) {
      repoInput.current?.focus();
    }
  }, [mode, repository, view, detail]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    const timer = window.setTimeout(async () => {
      setStatus("loading");
      try {
        const result = await request<CatalogSearch>("search", { query: query.trim() || "design" }, controller.signal);
        if (controller.signal.aborted) return;
        if (result.status !== "ok") throw new Error("Try again or list skills from a Git repository.");
        const rows = result.skills.map(toSelection);
        setItems(rows);
        setStatus("ready");
      } catch (failure) {
        if (controller.signal.aborted) return;
        setItems([]);
        setStatus("ready");
        setError(messageFor(failure));
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, refresh]);

  useEffect(() => () => pendingRepository.current?.abort(), []);

  async function listRepository(event: React.FormEvent) {
    event.preventDefault();
    if (!repositoryText.trim()) return;
    pendingRepository.current?.abort();
    const controller = new AbortController();
    pendingRepository.current = controller;
    setRepoError("");
    setSaved(false);
    setRepoBusy(true);
    setRepository(undefined);
    setSelected(undefined);
    setDetail(false);
    try {
      const result = await request<RepositoryResults>("repository", { source: repositoryText }, controller.signal);
      if (controller.signal.aborted) return;
      setRepository(result);
    } catch (failure) {
      if (!controller.signal.aborted) setRepoError(messageFor(failure));
    } finally {
      if (!controller.signal.aborted) setRepoBusy(false);
    }
  }

  function sourceForm() {
    pendingRepository.current?.abort();
    setMode("repository");
    setRepository(undefined);
    setRepositoryText("");
    setRepoError("");
    setRepoBusy(false);
    setSelected(undefined);
    setDetail(false);
    setView("summary");
  }

  function catalogMode() {
    pendingRepository.current?.abort();
    setRepoBusy(false);
    setMode("catalog");
    setSelected(undefined);
    setDetail(false);
    setView("summary");
    requestAnimationFrame(() => (addRepositoryButton.current ?? searchInput.current)?.focus());
  }

  const repositoryEntryBack = origin && discoverRequest?.mode === "repository" ? goBack : catalogMode;
  const repositoryEntryLabel = origin && discoverRequest?.mode === "repository" ? origin.label : "Back to search";

  function returnToList() {
    const shouldFocusOpen = view !== "summary" && mode === "catalog" && !window.matchMedia("(max-width: 900px)").matches;
    if (mode === "repository" || selected && !items.includes(selected)) setSelected(undefined);
    setDetail(false);
    setView("summary");
    requestAnimationFrame(() => {
      const { scroll, bodyScroll, listScroll, key } = resultsPosition.current;
      if (discoverBody.current) discoverBody.current.scrollTop = bodyScroll;
      if (resultsList.current) resultsList.current.scrollTop = listScroll;
      window.scrollTo({ top: scroll, behavior: "instant" });
      const row = key ? discoverSection.current?.querySelector<HTMLButtonElement>(`[data-skill-key="${CSS.escape(key)}"]`) : undefined;
      const target = (shouldFocusOpen && openButton.current) || row || (mode === "catalog" ? searchInput : repoInput).current;
      target?.focus({ preventScroll: true });
    });
  }

  function goBack() {
    if (!origin) { returnToList(); return; }
    setSelected(undefined);
    setDetail(false);
    setView("summary");
    setMode("catalog");
    pendingRepository.current?.abort();
    origin.onBack();
  }

  function editRepository() {
    pendingRepository.current?.abort();
    setRepoBusy(false);
    setRepository(undefined);
    setSelected(undefined);
    setRepoError("");
  }

  function rememberResults(key: string) {
    resultsPosition.current = {
      key, scroll: window.scrollY, bodyScroll: discoverBody.current?.scrollTop ?? 0,
      listScroll: resultsList.current?.scrollTop ?? 0,
    };
  }

  function openSkill(skill: SkillSelection) {
    if (mode === "repository" || !detail || !window.matchMedia("(max-width: 900px)").matches) rememberResults(skillKey(skill.ref));
    setSelected(skill);
    setDetail(true);
    setView("files");
    setViewSource(false);
    setCopyKey(undefined);
  }

  function updateSaved(data: SavedState) {
    savedRead.current?.abort();
    setSavedError("");
    setSavedState(data);
  }

  async function saveRepository() {
    if (!repository || savingRepo) return;
    setSavingRepo(true);
    setRepoError("");
    try {
      await request("save", { type: "repository.add", repository: repository.repository });
      setSaved(true);
    } catch (failure) {
      setRepoError(messageFor(failure));
    } finally {
      setSavingRepo(false);
    }
  }

  function chooseSkill(item: SkillSelection, checked: boolean) {
    const key = selectionKey(item.ref);
    setSelection((selected) => {
      if (!checked) return selected.filter(({ ref }) => selectionKey(ref) !== key);
      if (selected.length >= MAX_INSTALL_SKILLS || selected.some(({ ref }) =>
        sanitizeInstallName(ref.name) === sanitizeInstallName(item.ref.name))) return selected;
      return [...selected, item];
    });
  }

  function installSkill(item: SkillSelection) {
    onInstall([item], (outcomes) => {
      if (outcomes.some(installedOutcome)) setViewSource(false);
    }, () => discoverSection.current?.querySelector("h2[tabindex='-1']") ?? null);
  }

  function installSelection() {
    onInstall(selection, (outcomes) => {
      const completed = new Set(outcomes.filter(installedOutcome).map(({ name }) => name));
      const keys = new Set(selection.filter(({ ref }) => completed.has(ref.name)).map(({ ref }) => selectionKey(ref)));
      setSelection((selected) => selected.filter(({ ref }) => !keys.has(selectionKey(ref))));
    }, () => mode === "catalog" ? searchInput.current : discoverSection.current?.querySelector("button[data-skill-key]") ?? null);
  }

  function selectionControl(item: SkillSelection) {
    const selected = selection.some(({ ref }) => selectionKey(ref) === selectionKey(item.ref));
    const nameTaken = selection.some(({ ref }) => sanitizeInstallName(ref.name) === sanitizeInstallName(item.ref.name));
    const disabled = !selected && (nameTaken || selection.length >= MAX_INSTALL_SKILLS);
    return <Checkbox.Root className="install-checkbox discover-select" checked={selected} disabled={disabled}
      aria-label={`Select ${item.title ?? item.ref.name} for installation`}
      title={disabled ? (nameTaken ? "A selected skill already uses this install name." : `Select up to ${MAX_INSTALL_SKILLS} skills.`) : undefined}
      onCheckedChange={(checked) => chooseSkill(item, checked)}>
      <Checkbox.Indicator><Check aria-hidden="true" /></Checkbox.Indicator>
    </Checkbox.Root>;
  }

  const selectionActions = selection.length > 0 && <div className="discover-selection">
    <strong role="status">{selection.length} selected</strong>
    <div className="controls">
      <Button variant="ghost" onClick={() => setSelection([])}>Clear selection</Button>
      <Button onClick={installSelection}>Install selected</Button>
    </div>
  </div>;

  const reviewing = view !== "summary";
  const rows = mode === "repository" ? repository?.skills ?? [] : items;
  const display = selected ?? (mode === "catalog" ? rows[0] : undefined);
  const copies = display ? installed.filter((item) => matchesInstalledSkill(display.ref, item)) : [];
  const displayedCopy = copies.find((item) => scopeKey(item.scope) === copyKey) ?? copies[0];
  const waitingForInventory = hostReady && !displayedCopy && (!inventory.global || folderUris.some((uri) => !inventory[uri]));
  const backLabel = externalSkill && origin ? origin.label : "Back to results";
  const back = externalSkill && origin ? goBack : returnToList;
  const catalogLoading = mode === "catalog" && status === "loading" && !reviewing;
  const browsing = !reviewing && (mode === "catalog" || !!repository && !detail);

  const body = <>
    {!reviewing && <div className="discover-header">
      {mode === "catalog" && discoverRequest && origin && <BackButton onClick={goBack}>{origin.label}</BackButton>}
      {mode === "repository" && <div className="controls">
        <BackButton onClick={repository ? editRepository : repositoryEntryBack}>
          {repository ? "Back to repository entry" : repositoryEntryLabel}
        </BackButton>
        {repository && <BackButton onClick={repositoryEntryBack}>{repositoryEntryLabel}</BackButton>}
      </div>}
      {mode === "catalog" ? <>
        <h2 className="discover-title"><span>Discover</span><span>Discover skills</span></h2>
        <div className="discover-toolbar">
          <label className="field"><span className="discover-search-label">Search Skills.sh</span>
            <div className="search">
              <Search aria-hidden="true" />
              <Input ref={searchInput} type="search" value={query} maxLength={180} aria-label="Search Skills.sh"
                placeholder="Search Skills.sh" onChange={(event) => {
                  onQuery(event.target.value);
                  setSelected(undefined);
                  setDetail(false);
                }} />
            </div>
          </label>
          <Button ref={addRepositoryButton} size="lg" variant="outline" onClick={sourceForm}>Add repository</Button>
        </div>
      </> : repository ? <div className="section-header">
        <div><h2>{repository.repository.sourceId}</h2>
          <p className="quiet">Repository source · {rows.length} {rows.length === 1 ? "skill" : "skills"}</p></div>
        <Button size="lg" variant="outline" disabled={savingRepo || saved} onClick={() => void saveRepository()}>
          {saved ? "Repository saved" : savingRepo ? "Saving…" : "Save repository"}
        </Button>
      </div> : <>
        <div className="section-header">
          <div><h2>Add repository</h2><p className="quiet">List the skills in a Git repository before choosing what to install.</p></div>
        </div>
        <form className="repository-form" onSubmit={listRepository}>
          <label className="field">Repository URL or shorthand
            <Input ref={repoInput} value={repositoryText} onChange={(event) => setRepositoryText(event.target.value)} maxLength={2000}
              placeholder="owner/repository or a Git URL" />
          </label>
          <p className="quiet">Private repositories use the Git credentials configured on this machine.</p>
          <div className="controls justify-between">
            <Button type="button" size="lg" variant="ghost" onClick={repositoryEntryBack}>Cancel</Button>
            <Button type="submit" size="lg" disabled={!repositoryText.trim() || repoBusy}>
              {repoBusy ? "Listing skills…" : "List skills"}
            </Button>
          </div>
        </form>
      </>}
      {mode === "catalog" && error && <div className="stack">
        <Notice error title="Skills.sh search is unavailable" detail={error} />
        <Button className="justify-self-start" variant="outline" onClick={() => setRefresh((old) => old + 1)}>Retry search</Button>
      </div>}
      {mode === "repository" && repoError && <Notice error title="Could not list or save the repository" detail={repoError} />}
      {mode === "catalog" && status === "ready" && !error && !rows.length && (
        <EmptyState title="No skills match your search" detail="Try a broader search or add a repository." />
      )}
    </div>}

    {!reviewing && mode === "repository" && repoBusy && <div className="repository-rows" aria-busy="true">
      <LoadingPlaceholder label="Listing repository skills" />
    </div>}

    {!reviewing && mode === "repository" && repository && !detail && <div className="discover-results discover-repository-results">
      {rows.length ? <ul className="rows repository-rows" aria-label="Repository skills" ref={resultsList}>
        {rows.map((item, index) => <li className="skill-row repository-selectable" key={item.ref.name + index}>
          {selectionControl(item)}
          <span className="row-primary">
            <strong>{item.title ?? item.ref.name}{favoriteKeys.has(skillKey(item.ref)) && <FavoriteStar />}
              {installed.some((copy) => matchesInstalledSkill(item.ref, copy)) && <InstalledBadge />}</strong>
            <small>{item.summary}</small>
          </span>
          <GitHubStarCount value={repositoryStars[item.ref.sourceId]} />
          <Button variant="outline" data-skill-key={skillKey(item.ref)} onClick={() => openSkill(item)}>Open</Button>
        </li>)}
      </ul> : <EmptyState title="No skills found" detail="This repository did not list any compatible skills." />}
      <div className="controls discover-repository-links">
        {repository.repositoryUrl && <Button variant="outline" onClick={() => {
          void request("openExternal", { url: repository.repositoryUrl }).catch((failure) => setRepoError(messageFor(failure)));
        }}>Open repository</Button>}
        <Button variant="ghost" onClick={sourceForm}>Add another repository</Button>
      </div>
    </div>}

    {catalogLoading ? <div className="discover-grid" aria-busy="true">
      <div className="discover-results discover-loading">
        <h3 className="split-title">{query.trim() ? "Search results" : "Browse skills"}</h3>
        <LoadingPlaceholder label="Loading skills" kind="catalog" rows={5} />
      </div>
      <div className="discover-detail">
        <div className="detail discover-summary"><LoadingPlaceholder kind="summary" /></div>
      </div>
    </div> : ((mode === "catalog" && rows.length > 0) || display) && <div className="discover-grid">
      {!reviewing && mode === "catalog" && <div className="discover-results" aria-busy={status === "loading"}>
        <h3 className="split-title">{query.trim() ? `${rows.length} ${rows.length === 1 ? "result" : "results"}` : "Browse skills"}</h3>
        <ul className="rows" aria-label="Skills" ref={resultsList}>
          {rows.map((item) => {
            const key = skillKey(item.ref);
            return <li className="discover-selectable" key={item.catalog?.id ?? key} data-metric-key={item.catalog?.source?.toLowerCase()}>
              {selectionControl(item)}
              <button type="button" className="skill-row discover-row" data-skill-key={key} aria-pressed={display === item}
                onClick={() => {
                  rememberResults(key);
                  setSelected(item);
                  setDetail(true);
                  requestAnimationFrame(() => {
                    if (compactBack.current?.getClientRects().length) compactBack.current.focus();
                  });
                }}>
                <span className="row-primary">
                  <strong>{item.title ?? item.ref.name}{favoriteKeys.has(key) && <FavoriteStar />}
                    {installed.some((copy) => matchesInstalledSkill(item.ref, copy)) && <InstalledBadge />}</strong>
                  <small>{item.ref.sourceId}</small>
                </span>
                <span className="metric">{countLabel(item.catalog?.installs, "installs")}</span>
                <GitHubStarCount value={stars[(item.catalog?.source ?? item.ref.sourceId).toLowerCase()]} />
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </li>;
          })}
        </ul>
      </div>}
      {display && <div className="discover-detail">
        {view === "summary" && <BackButton ref={compactBack} className="compact-back" onClick={returnToList}>Back to results</BackButton>}
        {view === "files" && !viewSource && waitingForInventory ? <div className="section" aria-busy="true">
          <BackButton onClick={back}>{backLabel}</BackButton>
          <LoadingPlaceholder label="Checking for an installed copy" kind="summary" />
        </div> : view === "files" && !viewSource && displayedCopy ? <DiscoverInstalledPreview
          key={JSON.stringify([scopeKey(displayedCopy.scope), displayedCopy.name])}
          item={displayedCopy} copies={copies} skill={display} folders={folders} folder={folder} trusted={trusted}
          onCopy={(item) => setCopyKey(scopeKey(item.scope))} onManage={() => onManageInstalled(displayedCopy)}
          onShowSource={() => setViewSource(true)} onInstall={installSkill}
          backLabel={backLabel} onBack={back}
          stars={stars[(display.catalog?.source ?? display.ref.sourceId).toLowerCase()] ?? repositoryStars[display.ref.sourceId]} />
          : <SkillReview key={skillKey(display.ref)} active={active} skill={display} view={view} onView={setView}
          installed={displayedCopy}
          savedState={savedState} savedError={savedError} onSaved={updateSaved} onRetrySaved={() => setSavedRefresh((value) => value + 1)}
          openButton={openButton} onOpen={() => openSkill(display)} onBack={back} backLabel={backLabel}
          stars={stars[(display.catalog?.source ?? display.ref.sourceId).toLowerCase()] ?? repositoryStars[display.ref.sourceId]}
          onInstall={() => installSkill(display)} />}
      </div>}
    </div>}
  </>;

  return <section ref={discoverSection} className="section discover" data-compact-detail={detail && !!display}
    data-mode={mode} data-review={reviewing} data-scroll-results={browsing || undefined} aria-label="Discover">
    <div className="discover-body" ref={discoverBody}>{body}</div>
    {browsing && selectionActions && <div className="discover-selection-slot">{selectionActions}</div>}
  </section>;
}

function DiscoverInstalledPreview({ item, copies, skill, stars, folders, folder, trusted, backLabel, onBack, onCopy,
  onManage, onShowSource, onInstall }: {
  item: InstalledSkill;
  copies: InstalledSkill[];
  skill: SkillSelection;
  stars?: number | null;
  folders: FolderInfo[];
  folder?: FolderInfo;
  trusted: boolean;
  backLabel: string;
  onBack(): void;
  onCopy(item: InstalledSkill): void;
  onManage(): void;
  onShowSource(): void;
  onInstall(skill: SkillSelection): void;
}) {
  const [file, setFile] = useState("SKILL.md");
  function label({ scope }: InstalledSkill) {
    if (scope.kind === "global") return "Installed · Global";
    const folderName = folders.find(({ uri }) => uri === scope.folderUri)?.name;
    return folderName ? `Installed · Workspace · ${folderName}` : "Installed · Workspace";
  }
  const otherScope = item.scope.kind === "global" ? "workspace" : "global";
  const otherAvailable = otherScope === "global" || trusted && !!folder;
  const hasOther = copies.some(({ scope }) => scope.kind === otherScope &&
    (scope.kind === "global" || scope.folderUri === folder?.uri));
  return <InstalledInspector item={item} upstream={skill.ref} file={file} onSelect={setFile}
    stars={stars} installs={skill.catalog?.installs} backLabel={backLabel} onBack={onBack}
    status={<div className="controls installed-inspector-status">
      {copies.length === 1 ? <Badge variant="secondary">{label(item)}</Badge> : copies.map((copy) =>
        <Button key={scopeKey(copy.scope)} variant="outline" size="sm" aria-pressed={copy === item}
          onClick={() => onCopy(copy)}>{label(copy)}</Button>)}
      {item.status === "modified" && <Badge variant="outline">Local changes</Badge>}
      {item.status === "untracked" && <Badge variant="outline">Untracked</Badge>}
      {!!item.agents.length && <span className="quiet">{item.agents.join(", ")}</span>}
    </div>}
    actions={<>
      <Button variant="outline" size="lg" onClick={onShowSource}>View source skill</Button>
      {otherAvailable && !hasOther && <Button variant="outline" size="lg" onClick={() => onInstall({
        ...skill, ref: { ...skill.ref, ref: item.lockEntry?.ref ?? skill.ref.ref },
        destinationHint: otherScope, existingInstallation: { scope: item.scope, agents: item.agents },
      })}>{otherScope === "global" ? "Install globally" : "Install in workspace"}</Button>}
    </>}
    primary={<Button size="lg" onClick={onManage}>Manage installation</Button>} />;
}

function InstalledBadge() {
  return <Badge className="discover-installed-badge" variant="secondary">Installed</Badge>;
}

function FavoriteStar() {
  return <span className="favorite-mark" role="img" aria-label="Favorite skill">
    <Star size={15} fill="currentColor" aria-hidden="true" />
  </span>;
}

function toSelection(skill: CatalogSkill): SkillSelection {
  return {
    catalog: skill,
    title: skill.name,
    repositoryUrl: `https://github.com/${skill.source}`,
    ref: { sourceId: skill.source.toLowerCase(), name: skill.skillName, source: `https://github.com/${skill.source}.git` },
  };
}
