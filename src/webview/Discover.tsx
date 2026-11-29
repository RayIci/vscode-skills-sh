import { ArrowLeft, ChevronRight, Search, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogSearch, CatalogSkill } from "../host/catalog";
import type { SavedState } from "../host/saved";
import type { Scope } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { countLabel, EmptyState, GitHubStarCount, messageFor, Notice } from "./feedback";
import { InstallReview } from "./InstallReview";
import { SkillReview, type SkillView } from "./SkillReview";
import { skillKey, type SkillSelection } from "./skill-types";
import "./discover.css";

interface RepositoryResults {
  repository: { sourceId: string; source: string };
  repositoryUrl?: string;
  skills: SkillSelection[];
}

interface Props {
  active: boolean;
  query: string;
  onQuery(value: string): void;
  folders: FolderInfo[];
  folder?: FolderInfo;
  trusted: boolean;
  externalSkill?: SkillSelection;
  discoverRequest?: { mode: "catalog" | "repository" };
  onInstalled(): void;
  onViewInstalled(scope: Scope): void;
}

export function Discover({ active, query, onQuery, folders, folder, trusted, externalSkill, discoverRequest, onInstalled, onViewInstalled }: Props) {
  const [items, setItems] = useState<SkillSelection[]>([]);
  const [stars, setStars] = useState<Record<string, number | null>>({});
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
  const [install, setInstall] = useState<SkillSelection>();
  const [refresh, setRefresh] = useState(0);
  const [savedState, setSavedState] = useState<SavedState>();
  const [savedError, setSavedError] = useState("");
  const [savedRefresh, setSavedRefresh] = useState(0);
  const savedRead = useRef<AbortController | null>(null);
  const favoriteKeys = useMemo(() => new Set(savedState?.favorites.map(skillKey)), [savedState]);
  const pendingRepository = useRef<AbortController | null>(null);
  const repoInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const catalogRows = useRef<HTMLUListElement>(null);
  const compactBack = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const discoverSection = useRef<HTMLElement>(null);
  const resultsPosition = useRef({ scroll: 0, listScroll: 0, key: "" });
  const knownStars = useRef(stars);
  knownStars.current = stars;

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
    setInstall(externalSkill.destinationHint ? externalSkill : undefined);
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
    setInstall(undefined);
  }, [discoverRequest]);

  useEffect(() => {
    if (mode === "repository" && !repository && view === "summary" && !detail) {
      repoInput.current?.focus();
    }
  }, [mode, repository, view, detail]);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    setError("");
    const timer = window.setTimeout(async () => {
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

  useEffect(() => {
    if (!active || install || mode !== "catalog" || status !== "ready" || view !== "summary" || !catalogRows.current) return;
    const controller = new AbortController();
    const pending = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const source = (entry.target as HTMLElement).dataset.catalogSource;
        if (!entry.isIntersecting || !source || pending.has(source) || knownStars.current[source] != null) continue;
        pending.add(source);
        void request<number | null>("metadata", { sourceOnly: source }, controller.signal).then((count) => {
          setStars((current) => ({ ...current, [source]: count }));
        }, () => {});
      }
    }, { root: catalogRows.current });
    for (const row of catalogRows.current.querySelectorAll("[data-catalog-source]")) observer.observe(row);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [active, install, items, mode, status, view]);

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
      void request<number | null>("metadata", { sourceOnly: result.repository.sourceId }, controller.signal).then(
        (count) => setStars((current) => ({ ...current, [result.repository.sourceId]: count })),
        () => {},
      );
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
    requestAnimationFrame(() => searchInput.current?.focus());
  }

  function returnToList() {
    const shouldFocusOpen = view !== "summary" && mode === "catalog" && !window.matchMedia("(max-width: 900px)").matches;
    if (mode === "repository" || selected && !items.includes(selected)) setSelected(undefined);
    setDetail(false);
    setView("summary");
    requestAnimationFrame(() => {
      const { scroll, listScroll, key } = resultsPosition.current;
      if (catalogRows.current) catalogRows.current.scrollTop = listScroll;
      window.scrollTo({ top: scroll, behavior: "instant" });
      const row = key ? discoverSection.current?.querySelector<HTMLButtonElement>(`[data-skill-key="${CSS.escape(key)}"]`) : undefined;
      const target = (shouldFocusOpen && openButton.current) || row || (mode === "catalog" ? searchInput : repoInput).current;
      target?.focus({ preventScroll: true });
    });
  }

  function rememberResults(key: string) {
    resultsPosition.current = { key, scroll: window.scrollY, listScroll: catalogRows.current?.scrollTop ?? 0 };
  }

  function openSkill(skill: SkillSelection) {
    if (mode === "repository" || !detail || !window.matchMedia("(max-width: 900px)").matches) rememberResults(skillKey(skill.ref));
    setSelected(skill);
    setDetail(true);
    setView("files");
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

  if (install) {
    return <InstallReview skill={install} folders={folders} folder={folder} trusted={trusted}
      onBack={() => setInstall(undefined)} onInstalled={onInstalled} onViewInstalled={(scope) => {
        setInstall(undefined);
        onViewInstalled(scope);
      }} />;
  }
  const reviewing = view !== "summary";
  const rows = mode === "repository" ? repository?.skills ?? [] : items;
  const display = selected ?? (mode === "catalog" && status === "ready" ? rows[0] : undefined);

  return <section ref={discoverSection} className="section discover" data-compact-detail={detail && !!display} data-review={reviewing} aria-label="Discover">
    {!reviewing && <div className="discover-header">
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
          <Button size="lg" variant="outline" onClick={sourceForm}>Add repository</Button>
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
            <Button type="button" size="lg" variant="ghost" onClick={catalogMode}>Cancel</Button>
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
      {((mode === "catalog" && status === "loading") || (mode === "repository" && repoBusy)) && (
        <p className="quiet" role="status">{mode === "catalog" ? "Loading skills…" : "Listing repository skills…"}</p>
      )}
      {mode === "catalog" && status === "ready" && !error && !rows.length && (
        <EmptyState title="No skills match your search" detail="Try a broader search or add a repository." />
      )}
    </div>}

    {!reviewing && mode === "repository" && repository && !detail && <>
      {rows.length ? <ul className="rows repository-rows" aria-label="Repository skills">
        {rows.map((item, index) => <li className="skill-row" key={item.ref.name + index}>
          <span className="row-primary">
            <strong>{item.title ?? item.ref.name}{favoriteKeys.has(skillKey(item.ref)) && <FavoriteStar />}</strong>
            <small>{item.summary}</small>
          </span>
          <GitHubStarCount value={stars[item.ref.sourceId]} />
          <Button variant="outline" data-skill-key={skillKey(item.ref)} onClick={() => openSkill(item)}>Open</Button>
        </li>)}
      </ul> : <EmptyState title="No skills found" detail="This repository did not list any compatible skills." />}
      <div className="controls">
        {repository.repositoryUrl && <Button variant="outline" onClick={() => {
          void request("openExternal", { url: repository.repositoryUrl }).catch((failure) => setRepoError(messageFor(failure)));
        }}>Open repository</Button>}
        <Button variant="ghost" onClick={sourceForm}>Add another repository</Button>
        <Button variant="ghost" onClick={catalogMode}>Back to search</Button>
      </div>
    </>}

    {((mode === "catalog" && status === "ready" && rows.length > 0) || display) && <div className="discover-grid">
      {!reviewing && mode === "catalog" && <div className="discover-results">
        <h3 className="split-title">{query.trim() ? `${rows.length} ${rows.length === 1 ? "result" : "results"}` : "Browse skills"}</h3>
        <ul className="rows" aria-label="Skills" ref={catalogRows}>
          {rows.map((item) => {
            const key = skillKey(item.ref);
            return <li key={item.catalog?.id ?? key} data-catalog-source={item.catalog?.source}>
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
                  <strong>{item.title ?? item.ref.name}{favoriteKeys.has(key) && <FavoriteStar />}</strong>
                  <small>{item.ref.sourceId}</small>
                </span>
                <span className="metric">{countLabel(item.catalog?.installs, "installs")}</span>
                <GitHubStarCount value={stars[item.catalog?.source ?? item.ref.sourceId]} />
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </li>;
          })}
        </ul>
      </div>}
      {display && <div className="discover-detail">
        {view === "summary" && <Button ref={compactBack} className="compact-back" variant="ghost" onClick={returnToList}>
          <ArrowLeft data-icon="inline-start" />Back to results
        </Button>}
        <SkillReview key={skillKey(display.ref)} skill={display} view={view} onView={setView}
          savedState={savedState} savedError={savedError} onSaved={updateSaved} onRetrySaved={() => setSavedRefresh((value) => value + 1)}
          openButton={openButton} onOpen={() => openSkill(display)} onBack={returnToList}
          stars={stars[display.catalog?.source ?? display.ref.sourceId]} onInstall={() => setInstall(display)} />
      </div>}
    </div>}
  </section>;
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
    ref: { sourceId: skill.source, name: skill.skillName, source: `https://github.com/${skill.source}.git` },
  };
}
