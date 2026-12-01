import { useEffect, useRef, useState } from "react";
import type { AgentTarget, MutationOutcome, RemoveReview, UpdateReview } from "../host/operations";
import type { PreviewFileContent } from "../host/preview";
import type { InstalledSkill, Scope, UpdateCheck, UpdateCheckEntry } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Skeleton } from "./components/ui/skeleton";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { EmptyState, GitHubStars, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";
import { InstalledInspector } from "./InstalledInspector";
import { pollMissingMetric, useVisibleMetrics } from "./use-visible-metrics";
import "./installed.css";

type ScopeKind = Scope["kind"];
const updateScanInterval = 15 * 60_000;

interface Props {
  active: boolean;
  hostReady: boolean;
  folder?: FolderInfo;
  trusted: boolean;
  navigation?: { scope: ScopeKind; updatesOnly: boolean; item?: InstalledSkill };
  inventoryEpoch: number;
  onCounts: React.Dispatch<React.SetStateAction<Record<ScopeKind, number>>>;
  onCatalog(skill: SkillSelection): void;
  onInstall(skill: SkillSelection): void;
  onChange(): void;
}

interface ScopeData {
  inventory?: InstalledSkill[];
  agents?: AgentTarget[];
  error?: string;
}

interface Metrics {
  installs: number | null;
  stars: number | null;
}

interface Location {
  item: InstalledSkill;
  back: "inventory" | "detail" | "outcome";
}

interface Outcome {
  result: MutationOutcome;
  folderUri?: string;
  agentLinks: boolean;
  other?: InstalledSkill;
}

type View =
  | ({ mode: "detail" } & Location)
  | ({ mode: "file"; path: string; content: PreviewFileContent; removal?: RemoveReview } & Location)
  | ({ mode: "update"; review: UpdateReview } & Location)
  | ({ mode: "remove"; review: RemoveReview } & Location);

const labels = {
  tracked: "Installed",
  untracked: "Untracked",
  modified: "Local changes",
  missing: "Files missing",
};

const scopeLabels = { workspace: "Workspace", global: "Global" };
const scopeKinds = ["workspace", "global"] as const;
const compactNumber = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const pendingUpdate = (entry?: UpdateCheckEntry) => entry?.updateAvailable || entry?.status === "update";
const hasFiles = (item: InstalledSkill) => item.status !== "missing" && !!item.path;
const opposite = (kind: ScopeKind) => kind === "workspace" ? "global" : "workspace";
const agentNames = (item: InstalledSkill) => item.agents.join(", ") || "Shared or undetected";
const scopeKey = (scope: Scope) => scope.kind === "workspace" ? scope.folderUri : "global";
const metricKey = (item: InstalledSkill) => JSON.stringify([scopeKey(item.scope), item.name, item.source, item.sourceType]);
const scopeFor = (kind: ScopeKind, folderUri?: string): Scope | undefined => kind === "global"
  ? { kind }
  : folderUri ? { kind, folderUri } : undefined;

const emptyData: Record<ScopeKind, ScopeData> = { workspace: {}, global: {} };

function sourceIdentity(item: InstalledSkill) {
  const source = item.lockEntry?.sourceUrl ?? item.sourceUrl ?? item.lockEntry?.source ?? item.source;
  if (!source) return undefined;
  if (item.sourceType !== "github" && item.lockEntry?.sourceType !== "github" && !/github\.com[/:]/i.test(source)) return source;
  const github = /^(?:(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:))?([\w.-]+)\/([\w.-]+)$/i
    .exec(source.replace(/\/$/, "").replace(/\.git$/i, ""));
  return github ? `github.com/${github[1]}/${github[2]}`.toLowerCase() : source;
}

function sameInstallationSource(item: InstalledSkill, candidate: InstalledSkill) {
  const source = sourceIdentity(item);
  const path = item.lockEntry?.skillPath;
  const candidatePath = candidate.lockEntry?.skillPath;
  return !!source && source === sourceIdentity(candidate) &&
    (item.renamedFrom ?? item.lockEntry?.skillName ?? item.name) === (candidate.renamedFrom ?? candidate.lockEntry?.skillName ?? candidate.name) &&
    (!path || !candidatePath || path === candidatePath) &&
    (item.lockEntry?.ref ?? null) === (candidate.lockEntry?.ref ?? null);
}

function hasGitHubMetrics(item: InstalledSkill) {
  return !!(item.source && item.sourceType === "github" || item.sourceUrl?.startsWith("https://github.com/"));
}

function Metric({ value }: { value?: number | null }) {
  if (value === undefined) return <Skeleton className="metric-skeleton" aria-label="Loading count" />;
  return value === null ? <span className="quiet"><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></span>
    : compactNumber.format(value);
}

function LocalChanges() {
  return <Notice title="Local changes" detail="Review your local edits before updating or removing this copy." />;
}

export function Installed({ active, hostReady, folder, trusted, navigation, inventoryEpoch, onCounts, onCatalog, onInstall, onChange }: Props) {
  const [destination, setDestination] = useState<ScopeKind>("workspace");
  const [filter, setFilter] = useState("all");
  const [updatesOnly, setUpdatesOnly] = useState(false);
  const [snapshot, setSnapshot] = useState({ key: "", data: emptyData });
  const [checks, setChecks] = useState<{ key: string; data: Partial<Record<ScopeKind, UpdateCheck>> }>({ key: "", data: {} });
  const [checkEpoch, setCheckEpoch] = useState(0);
  const [checking, setChecking] = useState(false);
  const [view, setView] = useState<View>();
  const [file, setFile] = useState("SKILL.md");
  const [removeAgent, setRemoveAgent] = useState("all");
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<Outcome>();
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [detailMetrics, setDetailMetrics] = useState<{ key: string; value: Metrics }>();
  const readAction = useRef<AbortController>(undefined);
  const mutationRunning = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const currentContext = useRef("");
  const inventoryTable = useRef<HTMLDivElement>(null);
  const inventoryOrigin = useRef<{ key: string; scroll: number }>(undefined);
  const detailOrigin = useRef<string>(undefined);
  const remainingInstallButton = useRef<HTMLButtonElement>(null);

  const folderUri = folder?.uri;
  const context = JSON.stringify([folderUri, inventoryEpoch]);
  currentContext.current = context;
  const kind = folder ? destination : "global";
  const data = snapshot.key === context ? snapshot.data : emptyData;
  const check = checks.key === context ? checks.data[kind] : undefined;
  const inventory = data[kind].inventory;
  const agents = data[kind].agents ?? [];
  const entries = new Map(check?.entries.map((entry) => [entry.name, entry]));
  const rows = inventory?.filter((item) =>
    (filter === "all" || item.agentIds.includes(filter)) && (!updatesOnly || pendingUpdate(entries.get(item.name))));
  const metricRows = (rows ?? []).filter(hasGitHubMetrics);
  const metrics = useVisibleMetrics<Metrics>(inventoryTable, active && !view && !!metricRows.length,
    JSON.stringify(metricRows.map(metricKey)), (key, signal) => {
      const item = metricRows.find((row) => metricKey(row) === key);
      return item ? request<Metrics>("inventoryMetrics", { scope: item.scope, name: item.name }, signal)
        : Promise.resolve({ installs: null, stars: null });
    }, (value) => value.stars === null, { installs: null, stars: null });
  const detailItem = view?.mode === "detail"
    ? data[view.item.scope.kind].inventory?.find(({ name }) => name === view.item.name) ?? view.item
    : undefined;
  const item = detailItem ?? view?.item;
  const detailKey = detailItem && metricKey(detailItem);
  const selectedMetrics = detailKey && (detailMetrics?.key === detailKey ? detailMetrics.value : metrics[detailKey]);
  const selectedSource = detailItem?.sourceUrl ?? (detailItem?.sourceType === "github" && detailItem.source
    ? `https://github.com/${detailItem.source}.git` : undefined);
  const selectedRef = detailItem && selectedSource ? {
    sourceId: detailItem.sourceId ?? detailItem.source ?? selectedSource, source: selectedSource,
    name: detailItem.renamedFrom ?? detailItem.name, ref: detailItem.lockEntry?.ref, path: detailItem.lockEntry?.skillPath,
  } : undefined;

  useEffect(() => { setFilter("all"); navigate(); }, [folderUri]);

  useEffect(() => {
    if (!navigation) return;
    setDestination(navigation.scope);
    setFilter("all");
    setUpdatesOnly(navigation.updatesOnly);
    navigate(navigation.item ? { mode: "detail", item: navigation.item, back: "inventory" } : undefined);
  }, [navigation]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setSnapshot((previous) => previous.key === context ? previous : { key: context, data: emptyData });

    function store(scope: ScopeKind, value: ScopeData) {
      if (controller.signal.aborted) return;
      setSnapshot((previous) => previous.key === context ? {
        key: context, data: { ...previous.data, [scope]: { ...previous.data[scope], ...value } },
      } : previous);
    }

    for (const destination of scopeKinds) {
      const scope = scopeFor(destination, folderUri);
      if (!scope) continue;
      void request<InstalledSkill[]>("inventory", { scope }, controller.signal)
        .then((inventory) => store(destination, { inventory }), (failure) => store(destination, { error: messageFor(failure) }));
      void request<AgentTarget[]>("agents", { scope }, controller.signal)
        .then((agents) => store(destination, { agents }), () => {});
    }

    return () => {
      controller.abort();
      readAction.current?.abort();
    };
  }, [active, context, folderUri]);

  useEffect(() => {
    if (!hostReady) return;
    const controller = new AbortController();
    let nextScan: number | undefined;
    setChecking(true);
    if (!folderUri) onCounts((counts) => ({ ...counts, workspace: 0 }));

    const requests = scopeKinds.flatMap((destination) => {
      const scope = scopeFor(destination, folderUri);
      if (!scope) return [];
      return [request<UpdateCheck>("check", { scope }, controller.signal)
        .catch((failure): UpdateCheck => ({ status: "unavailable", entries: [], diagnostics: messageFor(failure) }))
        .then((result) => {
          if (controller.signal.aborted) return;
          onCounts((counts) => ({ ...counts, [destination]: result.entries.filter(pendingUpdate).length }));
          setChecks((previous) => ({
            key: context,
            data: { ...(previous.key === context ? previous.data : {}), [destination]: result },
          }));
        })];
    });
    void Promise.all(requests).then(() => {
      if (controller.signal.aborted) return;
      setChecking(false);
      nextScan = window.setTimeout(refreshUpdates, updateScanInterval);
    });
    return () => {
      controller.abort();
      window.clearTimeout(nextScan);
    };
  }, [hostReady, context, folderUri, checkEpoch, onCounts]);

  useEffect(() => {
    if (!active || !detailItem || !detailKey || !hasGitHubMetrics(detailItem)) return;
    const controller = new AbortController();
    pollMissingMetric<Metrics>(controller.signal,
      () => request<Metrics>("inventoryMetrics", { scope: detailItem.scope, name: detailItem.name }, controller.signal),
      (value) => setDetailMetrics({ key: detailKey, value }),
      (value) => value.stars === null, { installs: null, stars: null });
    return () => controller.abort();
  }, [active, detailItem, detailKey, context]);

  useEffect(() => {
    if (active && view?.mode !== "detail" && view) heading.current?.focus();
  }, [active, view]);

  function navigate(next?: View, nextFile = "SKILL.md") {
    readAction.current?.abort();
    readAction.current = undefined;
    setLoading(false);
    setError("");
    setView(next);
    setFile(nextFile);
    setRemoveAgent("all");
  }

  function twin(item: InstalledSkill) {
    return data[opposite(item.scope.kind)].inventory?.find((copy) =>
      copy.status !== "missing" && sameInstallationSource(item, copy));
  }

  function rememberInventory(item: InstalledSkill, action = "skill") {
    inventoryOrigin.current = { key: action + metricKey(item), scroll: window.scrollY };
  }

  function choose(item: InstalledSkill) {
    setOutcome(undefined);
    rememberInventory(item);
    navigate({ mode: "detail", item, back: "inventory" });
  }

  function backFrom(view: View) {
    if (view.mode === "file" && view.removal) {
      navigate({ mode: "remove", item: view.item, back: view.back, review: view.removal }, file);
      return;
    }
    if (view.back === "detail") {
      navigate({ mode: "detail", item: view.item, back: outcome ? "outcome" : "inventory" }, file);
      requestAnimationFrame(() => {
        if (detailOrigin.current) document.querySelector<HTMLElement>(
          `[data-installed-action="${CSS.escape(detailOrigin.current)}"]`)?.focus({ preventScroll: true });
      });
      return;
    }
    navigate();
    if (view.back === "outcome") {
      requestAnimationFrame(() => remainingInstallButton.current?.focus());
      return;
    }
    const origin = inventoryOrigin.current;
    if (origin) requestAnimationFrame(() => {
      window.scrollTo({ top: origin.scroll, behavior: "instant" });
      inventoryTable.current?.querySelector<HTMLElement>(`[data-installed-origin="${CSS.escape(origin.key)}"]`)
        ?.focus({ preventScroll: true });
    });
  }

  async function read<T>(run: (signal: AbortSignal) => Promise<T>, show: (value: T) => void) {
    if (mutationRunning.current || readAction.current) return;
    const controller = new AbortController();
    readAction.current = controller;
    setLoading(true);
    setError("");
    try {
      const value = await run(controller.signal);
      if (!controller.signal.aborted && currentContext.current === context) show(value);
    } catch (failure) {
      if (!controller.signal.aborted && currentContext.current === context) setError(messageFor(failure));
    } finally {
      if (readAction.current === controller) {
        readAction.current = undefined;
        setLoading(false);
      }
    }
  }

  function inspect(item: InstalledSkill, path: string, back: Location["back"], removal?: RemoveReview) {
    void read(
      (signal) => request<PreviewFileContent>("readInstalled", { scope: item.scope, name: item.name, path }, signal),
      (content) => navigate({ mode: "file", item, back, path, content, removal }, file),
    );
  }

  function reviewUpdate(item: InstalledSkill, back: Location["back"]) {
    if (!canMutate(item)) return;
    if (back === "inventory") rememberInventory(item, "update");
    else detailOrigin.current = "update";
    void read(
      (signal) => request<UpdateReview>("reviewUpdate", { scope: item.scope, name: item.name }, signal),
      (review) => navigate({ mode: "update", item: review.install, back, review }, file),
    );
  }

  function reviewRemove(item: InstalledSkill, back: Location["back"], agentId = "all") {
    if (!canMutate(item)) return;
    detailOrigin.current = "remove";
    void read(
      (signal) => request<RemoveReview>("reviewRemove", {
        scope: item.scope, name: item.name, ...(agentId === "all" ? {} : { agentIds: [agentId] }),
      }, signal),
      (review) => navigate({ mode: "remove", item: review.install, back, review }, file),
    );
  }

  async function mutate(view: Extract<View, { mode: "update" | "remove" }>) {
    if (mutationRunning.current || !canMutate(view.item)) return;
    mutationRunning.current = true;
    setMutating(true);
    setError("");
    const other = twin(view.item);
    try {
      const result = await request<MutationOutcome>(view.mode, { id: view.review.id });
      if (currentContext.current === context) {
        navigate();
        setOutcome({ result, folderUri, agentLinks: view.mode === "remove" && view.review.effective === "agents", other });
      }
    } catch (failure) {
      if (currentContext.current === context) {
        navigate();
        setOutcome({ result: { scope: view.item.scope, name: view.item.name, status: "failed", reason: messageFor(failure) }, folderUri, agentLinks: false });
      }
    } finally {
      mutationRunning.current = false;
      setMutating(false);
      onChange();
    }
  }

  function pickScope(next: ScopeKind) {
    setDestination(next);
    setFilter("all");
    setUpdatesOnly(false);
    setOutcome(undefined);
    navigate();
  }

  function refreshUpdates() {
    setCheckEpoch((epoch) => epoch + 1);
  }

  function canMutate(item: InstalledSkill) {
    return item.scope.kind === "global" || trusted;
  }

  function scopeTitle(scope: ScopeKind) {
    return scope === "workspace" && folder ? `Workspace · ${folder.name}` : scopeLabels[scope];
  }

  function describedLocation(item: InstalledSkill) {
    return `${scopeTitle(item.scope.kind)} · ${agentNames(item)}`;
  }

  function agentLabels(item: InstalledSkill, ids: string[]) {
    const targets = data[item.scope.kind].agents;
    return ids.map((id) => targets?.find((target) => target.id === id)?.displayName ?? item.agents[item.agentIds.indexOf(id)] ?? id).join(", ");
  }

  function updated(item: InstalledSkill) {
    const result = checks.key === context ? checks.data[item.scope.kind] : undefined;
    return pendingUpdate(result?.entries.find((entry) => entry.name === item.name));
  }

  const upToDate = updatesOnly && !checking && checks.key === context
    && scopeKinds.filter((scope) => scope === "global" || folderUri).every((scope) =>
      checks.data[scope]?.status === "current" && checks.data[scope]?.entries.every((entry) => entry.status === "current"));
  const title = !view ? updatesOnly && !upToDate ? `${scopeLabels[kind]} updates` : "Installed"
    : view.mode === "file" ? view.path.split("/").at(-1)
    : view.mode === "update" ? `Review update · ${view.item.name}`
    : view.mode === "remove" ? `Remove ${view.item.name}` : view.item.name;
  const subtitle = !view ? upToDate ? folder ? "Workspace and global skills are up to date." : "Global skills are up to date."
    : updatesOnly
    ? kind === "workspace" ? "Skills with an update available in the selected workspace." : "Skills with an update available in global scope."
    : kind === "workspace" ? "Skills available in this workspace and on this machine." : "Manage skills installed globally on this machine."
    : view.mode === "file" ? `${view.item.name} · ${describedLocation(view.item)}`
    : view.mode === "remove" ? scopeTitle(view.item.scope.kind)
    : view.mode === "update" && view.review.comparison.status === "available"
      ? [view.item.source, scopeTitle(view.item.scope.kind), view.item.lockEntry?.commit
        ? `Installed ${view.item.lockEntry.commit.slice(0, 7)} → upstream ${view.review.comparison.revision.slice(0, 7)}`
        : `Upstream revision ${view.review.comparison.revision.slice(0, 7)}`].filter(Boolean).join(" · ")
    : describedLocation(view.item);
  const busy = loading || mutating;
  const otherInstallation = item && twin(item);
  const priorOther = outcome?.other;
  const remainingInstall = priorOther && data[priorOther.scope.kind].inventory?.find((copy) =>
    copy.name === priorOther.name && copy.status !== "missing" && sameInstallationSource(priorOther, copy));

  if (view?.mode === "detail" && detailItem) {
    const copies = otherInstallation && [detailItem, otherInstallation].sort(
      (left, right) => scopeKinds.indexOf(left.scope.kind) - scopeKinds.indexOf(right.scope.kind),
    );
    const otherScope = opposite(detailItem.scope.kind);
    const copyLabel = (copy: InstalledSkill) => `Installed · ${scopeTitle(copy.scope.kind)}`;
    const crossScope = selectedRef && !copies && data[otherScope].inventory && (otherScope === "global" || !!folder);
    const canUpdate = updated(detailItem);
    const installOther = crossScope && <Button variant={canUpdate ? "outline" : "default"} size="lg"
      disabled={busy || otherScope === "workspace" && !trusted}
      onClick={() => onInstall({
        ref: selectedRef, destinationHint: otherScope,
        existingInstallation: { scope: detailItem.scope, agents: detailItem.agents },
      })}>{otherScope === "global" ? "Install globally" : "Install in workspace"}</Button>;
    return <InstalledInspector key={metricKey(detailItem)} item={detailItem} upstream={selectedRef} file={file} onSelect={setFile}
      stars={hasGitHubMetrics(detailItem) ? (selectedMetrics || undefined)?.stars : null}
      installs={hasGitHubMetrics(detailItem) ? (selectedMetrics || undefined)?.installs : null}
      status={<div className="controls installed-inspector-status">
        {copies ? <>
          {copies.map((copy) => <Button key={copy.scope.kind} variant="outline" size="sm" disabled={busy}
            aria-pressed={copy.scope.kind === detailItem.scope.kind}
            onClick={() => {
              if (copy.scope.kind !== detailItem.scope.kind) navigate({ mode: "detail", item: copy, back: "inventory" });
            }}>{copyLabel(copy)}</Button>)}
          <span className="quiet">Viewing {scopeTitle(detailItem.scope.kind)} files</span>
        </> : <Badge variant="secondary">{copyLabel(detailItem)}</Badge>}
        {detailItem.status !== "tracked" && <Badge variant="outline">{labels[detailItem.status]}</Badge>}
        <span className="quiet">{agentNames(detailItem)}</span>
      </div>}
      backLabel={view.back === "outcome" ? "Back to removal result" : updatesOnly ? "Back to updates" : "Back to Installed"}
      onBack={() => backFrom(view)}
      actions={<>
        {selectedRef && <Button variant="outline" size="lg" disabled={busy} onClick={() => {
          if (detailItem.status === "untracked") onInstall({ ref: selectedRef, destinationHint: detailItem.scope.kind });
          else onCatalog({ ref: selectedRef, viewSource: true });
        }}>{detailItem.status === "untracked" ? "Review and retry" : "View source skill"}</Button>}
        {canUpdate && installOther}
        {detailItem.agentIds.length > 1 && <label className="field installed-removal-target"><span className="sr-only">Remove from</span>
          <select value={removeAgent} disabled={busy || !canMutate(detailItem)} onChange={(event) => setRemoveAgent(event.target.value)}>
            <option value="all">Entire installation</option>
            {detailItem.agentIds.map((id) => <option key={id} value={id}>{agentLabels(detailItem, [id])}</option>)}
          </select>
        </label>}
        <Button variant="outline" size="lg" className="installed-remove-action" data-installed-action="remove"
          disabled={busy || !canMutate(detailItem)} onClick={() => reviewRemove(detailItem, "detail", removeAgent)}>Remove skill</Button>
      </>}
      primary={canUpdate ? <Button size="lg" data-installed-action="update" disabled={busy || !canMutate(detailItem)}
        onClick={() => reviewUpdate(detailItem, "detail")}>Review update</Button> : installOther}
      feedback={<>
        {error && <Notice error title="Installed skills need attention" detail={error} />}
        {loading && <LoadingPlaceholder label="Loading installation details" kind="document" rows={2} />}
        {detailItem.status === "modified" && <LocalChanges />}
        {detailItem.status === "untracked" && <Notice title="Updates need a tracked source" detail={selectedRef
          ? "Review the source installation to retry recording this skill."
          : "This skill has no tracked upstream source."} />}
      </>} />;
  }

  const backLabel = view?.mode === "file" && view.removal ? "Back to removal" : view?.back === "detail" ? "Back to skill"
    : updatesOnly ? "Back to updates" : "Back to Installed";
  const visibleOutcome = outcome && outcome.folderUri === folderUri ? outcome : undefined;

  return <section className="section installed" aria-labelledby="installed-heading">
    {view ? <BackButton disabled={mutating} onClick={() => backFrom(view)}>{backLabel}</BackButton>
      : visibleOutcome ? <BackButton onClick={() => setOutcome(undefined)}>Back to inventory</BackButton>
      : updatesOnly && <BackButton onClick={() => { setUpdatesOnly(false); setOutcome(undefined); navigate(); }}>
        {upToDate ? "Back to Installed" : "Show all installed"}
      </BackButton>}
    <div className="section-header installed-heading">
      <div>
        <h2 id="installed-heading" ref={heading} tabIndex={-1}>{title}</h2>
        <p className="quiet">{subtitle}</p>
      </div>
      {!view && (!updatesOnly || check?.status === "unavailable") && <Button variant="outline" disabled={checking || mutating}
        onClick={refreshUpdates}>{checking ? "Checking…" : "Refresh updates"}</Button>}
    </div>

    {error && <Notice error title="Installed skills need attention" detail={error} />}
    {loading && <LoadingPlaceholder label="Loading installation details" kind="document" rows={2} />}
    {!view && <>
      {updatesOnly ? <div className="controls installed-filters">
        <Badge variant="secondary">{upToDate && folder ? "All scopes" : scopeLabels[kind]}</Badge>
        <Badge variant="secondary">{upToDate ? "Up to date" : !check ? "Checking…" : check.status === "unavailable" ? "Check unavailable" : "Updates available"}</Badge>
      </div> : <div className="controls installed-filters">
        {scopeKinds.map((scope) => <Button size="sm" key={scope} className="installed-scope"
          variant={scope === kind ? "secondary" : "outline"} aria-pressed={scope === kind}
          disabled={(scope === "workspace" && !folder) || mutating} onClick={() => pickScope(scope)}>{scopeLabels[scope]}</Button>)}
        <label className="field installed-agent-filter">
          <span className="sr-only">Agent filter</span>
          <select value={filter} onChange={(event) => { setFilter(event.target.value); navigate(); }}>
            <option value="all">All agents</option>
            {agents.filter((agent) => agent.path).map((agent) => <option key={agent.id} value={agent.id}>{agent.displayName}</option>)}
          </select>
        </label>
        {filter !== "all" && <Button size="sm" variant="ghost" onClick={() => setFilter("all")}>Clear agent filter</Button>}
      </div>}
      {!folder && <Notice title="No workspace open" detail="Open a folder in VS Code to install or manage workspace skills." />}
      {kind === "workspace" && !trusted && <Notice title="Workspace is in Restricted Mode" detail="Trust this folder to change its installed skills." />}
      {check?.status === "unavailable" && <Notice title="Update check unavailable" detail={check.diagnostics ?? "Try again or inspect the installed files."} />}
      {visibleOutcome && <MutationResult outcome={{ ...visibleOutcome, other: remainingInstall }} trigger={remainingInstallButton}
        onView={(item) => navigate({ mode: "detail", item, back: "outcome" })} />}
      {data[kind].error && <Notice error title="Could not load installed skills" detail={data[kind].error} />}
      {(!inventory && !data[kind].error || inventory && updatesOnly && !check) && <div aria-busy="true">
        <LoadingPlaceholder label={inventory ? "Checking for updates" : "Loading installed skills"} kind="table" />
      </div>}
      {upToDate && <h3>All installed skills are up to date.</h3>}
      {!upToDate && rows?.length === 0 && (!updatesOnly || check && check.status !== "unavailable") && <EmptyState
        title={updatesOnly ? "No updates in this view" : filter === "all" ? "No installed skills in this scope" : "No installed skills for this agent"}
        detail={filter === "all" || updatesOnly ? undefined : "Choose another agent or clear the filter."} />}
      {!!rows?.length && <div ref={inventoryTable} className="installed-table-scroll">
        <table className="installed-table" aria-label="Installed skills">
          <colgroup><col className="installed-col-skill" /><col className="installed-col-installs" />
            <col className="installed-col-stars" /><col className="installed-col-scope" /><col className="installed-col-agent" />
            <col className="installed-col-status" /><col /></colgroup>
          <thead><tr>{["Skill", "Installs", "GitHub stars", "Scope", "Agent", "Status", "Update"].map((label) =>
            <th key={label} scope="col">{label === "GitHub stars" ? <GitHubStars /> : label}</th>)}</tr></thead>
          <tbody>{rows.map((item) => {
            const counts = metrics[metricKey(item)];
            const entry = entries.get(item.name);
            return <tr key={item.name} data-metric-key={hasGitHubMetrics(item) ? metricKey(item) : undefined}>
              <th scope="row">
                <Button variant="ghost" className="installed-row-link" aria-label={`${item.name}, ${agentNames(item)}`}
                  disabled={mutating} data-installed-origin={"skill" + metricKey(item)} onClick={() => choose(item)}>
                  <strong>{item.name}</strong><small>{item.source ?? "No upstream source"}</small>
                </Button>
              </th>
              <td className="installed-metric" data-column="Installs"><Metric value={hasGitHubMetrics(item) ? counts?.installs : null} /></td>
              <td className="installed-metric" data-column="GitHub stars"><Metric value={hasGitHubMetrics(item) ? counts?.stars : null} /></td>
              <td data-column="Scope">{scopeLabels[item.scope.kind]}</td>
              <td data-column="Agent">{agentNames(item)}</td>
              <td data-column="Status">{labels[item.status]}</td>
              <td data-column="Update">
                {pendingUpdate(entry) ?
                  <Button variant="outline" size="sm" disabled={busy || !canMutate(item)}
                    data-installed-origin={"update" + metricKey(item)} onClick={() => reviewUpdate(item, "inventory")}>Review update</Button>
                  : entry?.status === "unavailable" ?
                    <span className="quiet" title={entry.reason}>Unavailable</span> : <span className="quiet">—</span>}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </>}

    {view?.mode === "file" && <>
      <p className="quiet installed-file-path">{view.item.path}/{view.path}</p>
      {view.content.kind === "text" ? <pre className="skill-document installed-file-document">{view.content.text}</pre>
        : <Notice title="Preview unavailable" detail="Open this file in VS Code to inspect it." />}
      <div className="controls installed-footer">
        <Button variant="ghost" disabled={busy} onClick={() => void read(
          (signal) => request("openInstalled", { scope: view.item.scope, name: view.item.name, path: view.path }, signal), () => {},
        )}>Open in VS Code</Button>
      </div>
    </>}

    {view?.mode === "update" && <>
      {view.item.status === "modified" && <LocalChanges />}
      <UpdateComparison comparison={view.review.comparison} />
      <div className="controls installed-footer">
        <Button aria-busy={mutating} disabled={busy || !canMutate(view.item)} onClick={() => void mutate(view)}>{mutating ? "Applying…" : "Apply update"}</Button>
      </div>
    </>}

    {view?.mode === "remove" && <div className="installed-removal">
      <div className="installed-remove-summary">
        <dl className="summary-list">
          <dt>{view.review.removedAgentIds.length === 1 ? "Agent" : "Agents"}</dt>
          <dd>{agentLabels(view.item, view.review.removedAgentIds) || agentNames(view.item)}</dd>
          <dt>Install location</dt><dd>{view.item.path ?? "Location unavailable"}</dd>
          {otherInstallation && <><dt>Other installation</dt><dd>{describedLocation(otherInstallation)}</dd></>}
          {view.review.retainedAgentIds.length > 0 && <>
            <dt>Retained readers</dt><dd>{agentLabels(view.item, view.review.retainedAgentIds)}</dd>
          </>}
        </dl>
        <p>{view.review.reason ?? (view.review.effective === "agents" ? "The Skills CLI will remove links for the listed agents." :
          `The Skills CLI will remove the selected ${view.item.scope.kind} installation.`)}</p>
      </div>
      {view.item.status === "modified" && <LocalChanges />}
      <div className="controls installed-footer">
        <Button variant="ghost" disabled={mutating} onClick={() => backFrom(view)}>Cancel</Button>
        {hasFiles(view.item) && <Button variant="outline" disabled={busy}
          onClick={() => inspect(view.item, "SKILL.md", view.back, view.review)}>Review local file</Button>}
        <Button variant="destructive" aria-busy={mutating} disabled={busy || !canMutate(view.item)} onClick={() => void mutate(view)}>
          {mutating ? "Removing…" : view.review.effective === "agents" ? "Remove agent links" : `Remove ${view.item.scope.kind} copy`}
        </Button>
      </div>
    </div>}
  </section>;
}

function UpdateComparison({ comparison }: { comparison: UpdateReview["comparison"] }) {
  if (comparison.status === "unavailable") return <>
    <Notice title="Update preview unavailable" detail={comparison.reason} />
    <p>You can apply the update from the locked source.</p>
  </>;
  const changes = [
    { label: "Modified", files: comparison.changed },
    { label: "Added", files: comparison.added },
    { label: "Removed", files: comparison.removed },
    { label: "Unavailable", files: comparison.unavailable ?? [] },
  ];
  return <div className="installed-update-comparison">
    <div className="installed-update-files">
      <h3>Changed files</h3>
      {changes.every(({ files }) => !files.length) ? <p className="quiet">No file changes found.</p> :
        <ul>{changes.flatMap(({ label, files }) => files.map((path) => <li key={label + path} data-document={path === "SKILL.md"}>
          <span>{path}</span><small>{label}</small>
        </li>))}</ul>}
    </div>
    <div className="installed-update-document">
      <h3>SKILL.md</h3>
      <div className="diff" aria-label="SKILL.md before and after">
        <div className="stack"><strong>Installed</strong><pre className="skill-document">{comparison.before ?? "No installed SKILL.md"}</pre></div>
        <div className="stack"><strong>Upstream</strong><pre className="skill-document">{comparison.after ?? "No upstream SKILL.md"}</pre></div>
      </div>
      <p className="quiet">The CLI follows the latest revision of the locked source.</p>
    </div>
  </div>;
}

function MutationResult({ outcome, trigger, onView }: {
  outcome: Outcome;
  trigger: React.RefObject<HTMLButtonElement | null>;
  onView(item: InstalledSkill): void;
}) {
  const { result, agentLinks, other } = outcome;
  const title = result.status === "removed" ? agentLinks ? "Agent links removed" : `${scopeLabels[result.scope.kind]} installation removed`
    : result.status === "updated" ? `${result.name} updated`
    : result.status === "tracking-failed" ? "Tracking could not be verified"
    : result.status === "failed" ? `Could not change ${result.name}` : `${result.name} was unchanged`;
  const detail = result.reason ?? (result.status === "removed" && other
    ? `${other.name} is still installed in the ${other.scope.kind} scope for ${agentNames(other)}.` : undefined);
  return <div className="stack operation-outcome">
    <Notice title={title} detail={detail} error={result.status === "failed" || result.status === "tracking-failed"} />
    {result.status === "removed" && other && <div className="controls">
      <Button ref={trigger} onClick={() => onView(other)}>View remaining install</Button>
    </div>}
  </div>;
}
