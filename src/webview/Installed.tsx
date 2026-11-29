import { useEffect, useRef, useState } from "react";
import type { AgentTarget, MutationOutcome, RemoveReview, UpdateReview } from "../host/operations";
import type { PreviewFile, PreviewFileContent } from "../host/preview";
import type { InstalledSkill, Scope, UpdateCheck, UpdateCheckEntry } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { EmptyState, GitHubStars, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";
import "./installed.css";

type ScopeKind = Scope["kind"];
const updateScanInterval = 15 * 60_000;

interface Props {
  active: boolean;
  hostReady: boolean;
  folder?: FolderInfo;
  trusted: boolean;
  navigation?: { scope: ScopeKind; updatesOnly: boolean };
  inventoryEpoch: number;
  onCounts: React.Dispatch<React.SetStateAction<Record<ScopeKind, number>>>;
  onCatalog(skill: SkillSelection): void;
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
  back: "inventory" | "copies" | "detail";
}

interface Outcome {
  result: MutationOutcome;
  folderUri?: string;
  agentLinks: boolean;
  other?: InstalledSkill;
}

type View =
  | ({ mode: "copies" | "detail" } & Location)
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

function Metric({ value }: { value?: number | null }) {
  return value == null ? <span className="quiet"><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></span>
    : compactNumber.format(value);
}

function LocalChanges() {
  return <Notice title="Local changes" detail="Review your local edits before updating or removing this copy." />;
}

export function Installed({ active, hostReady, folder, trusted, navigation, inventoryEpoch, onCounts, onCatalog, onChange }: Props) {
  const [destination, setDestination] = useState<ScopeKind>("workspace");
  const [filter, setFilter] = useState("all");
  const [updatesOnly, setUpdatesOnly] = useState(false);
  const [snapshot, setSnapshot] = useState({ key: "", data: emptyData });
  const [checks, setChecks] = useState<{ key: string; data: Partial<Record<ScopeKind, UpdateCheck>> }>({ key: "", data: {} });
  const [checkEpoch, setCheckEpoch] = useState(0);
  const [checking, setChecking] = useState(false);
  const [view, setView] = useState<View>();
  const [file, setFile] = useState("SKILL.md");
  const [files, setFiles] = useState<{ item: InstalledSkill; paths: PreviewFile[] }>();
  const [removeAgent, setRemoveAgent] = useState("all");
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<Outcome>();
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [metrics, setMetrics] = useState<Record<string, Metrics>>({});
  const readAction = useRef<AbortController>(undefined);
  const mutationRunning = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasInDetail = useRef(false);
  const currentContext = useRef("");
  const latestMetrics = useRef(metrics);
  latestMetrics.current = metrics;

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
  const metricItems = (active && !view ? (rows ?? []).slice(0, 12) : view ? [view.item] : [])
    .filter((item) => (item.source && item.sourceType === "github") || item.sourceUrl?.startsWith("https://github.com/"));
  const metricItemsKey = JSON.stringify(metricItems.map(metricKey));
  const item = view?.item;
  const detailItem = view?.mode === "detail" ? item : undefined;
  const selectedMetrics = detailItem && metrics[metricKey(detailItem)];
  const selectedSource = detailItem?.sourceUrl ?? (detailItem?.sourceType === "github" && detailItem.source
    ? `https://github.com/${detailItem.source}.git` : undefined);
  const selectedRef = detailItem && selectedSource ? {
    sourceId: detailItem.source ?? selectedSource, source: selectedSource,
    name: detailItem.renamedFrom ?? detailItem.name, ref: detailItem.lockEntry?.ref, path: detailItem.lockEntry?.skillPath,
  } : undefined;

  useEffect(() => { setFilter("all"); }, [folderUri]);

  useEffect(() => {
    if (!navigation) return;
    setDestination(navigation.scope);
    setFilter("all");
    setUpdatesOnly(navigation.updatesOnly);
    navigate();
  }, [navigation]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setSnapshot({ key: context, data: emptyData });
    navigate();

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
    if (!active || !detailItem || !hasFiles(detailItem)) return;
    const controller = new AbortController();
    void request<PreviewFile[]>("inventoryFiles", { scope: detailItem.scope, name: detailItem.name }, controller.signal)
      .then((paths) => {
        if (!controller.signal.aborted) setFiles({ item: detailItem, paths });
      }, (failure) => {
        if (!controller.signal.aborted) setError(messageFor(failure));
      });
    return () => controller.abort();
  }, [active, detailItem, context]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void (async () => {
      // A small, sequential request window keeps inventory open fast even in very large workspaces.
      for (const item of metricItems) {
        if (controller.signal.aborted) break;
        const key = metricKey(item);
        if (latestMetrics.current[key]) continue;
        try {
          const value = await request<Metrics>("inventoryMetrics", { scope: item.scope, name: item.name }, controller.signal);
          if (!controller.signal.aborted && value) setMetrics((previous) => ({ ...previous, [key]: value }));
        } catch {
          if (!controller.signal.aborted) setMetrics((previous) => ({ ...previous, [key]: { installs: null, stars: null } }));
        }
      }
    })();
    return () => controller.abort();
    // The key tracks the item identities rather than the array created during render.
  }, [active, context, metricItemsKey]);

  useEffect(() => {
    if (active && (view || wasInDetail.current)) heading.current?.focus();
    wasInDetail.current = !!view;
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

  function choose(item: InstalledSkill) {
    setOutcome(undefined);
    navigate({ mode: item.status !== "missing" && twin(item) ? "copies" : "detail", item, back: "inventory" });
  }

  function backFrom(view: View) {
    if (view.mode === "file" && view.removal) {
      navigate({ mode: "remove", item: view.item, back: view.back, review: view.removal });
    } else {
      const nextBack = view.back === "detail" && twin(view.item) ? "copies" : "inventory";
      navigate(view.back === "inventory" ? undefined : { mode: view.back, item: view.item, back: nextBack },
        view.mode === "file" ? view.path : undefined);
    }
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
      (content) => navigate({ mode: "file", item, back, path, content, removal }),
    );
  }

  function reviewUpdate(item: InstalledSkill, back: Location["back"]) {
    if (!canMutate(item)) return;
    void read(
      (signal) => request<UpdateReview>("reviewUpdate", { scope: item.scope, name: item.name }, signal),
      (review) => navigate({ mode: "update", item: review.install, back, review }),
    );
  }

  function reviewRemove(item: InstalledSkill, back: Location["back"], agentId = "all") {
    if (!canMutate(item)) return;
    void read(
      (signal) => request<RemoveReview>("reviewRemove", {
        scope: item.scope, name: item.name, ...(agentId === "all" ? {} : { agentIds: [agentId] }),
      }, signal),
      (review) => navigate({ mode: "remove", item: review.install, back, review }),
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
    : view.mode === "copies" ? `${view.item.name} is installed in both scopes`
    : view.mode === "file" ? view.path.split("/").at(-1)
    : view.mode === "update" ? `Review update · ${view.item.name}`
    : view.mode === "remove" ? `Remove ${view.item.name}` : view.item.name;
  const subtitle = !view ? upToDate ? folder ? "Workspace and global skills are up to date." : "Global skills are up to date."
    : updatesOnly
    ? kind === "workspace" ? "Skills with an update available in the selected workspace." : "Skills with an update available in global scope."
    : kind === "workspace" ? "Skills available in this workspace and on this machine." : "Manage skills installed globally on this machine."
    : view.mode === "copies" ? "Each installation has its own location and lockfile."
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

  return <section className="section installed" aria-labelledby="installed-heading">
    <div className="section-header installed-heading">
      <div>
        <h2 id="installed-heading" ref={heading} tabIndex={-1}>{title}</h2>
        <p className="quiet">{subtitle}</p>
      </div>
      {!view && (!updatesOnly || check?.status === "unavailable") && <Button variant="outline" disabled={checking || mutating}
        onClick={refreshUpdates}>{checking ? "Checking…" : "Refresh updates"}</Button>}
      {detailItem?.sourceType === "github" && <dl className="installed-detail-metrics">
        <div><dt>Skills.sh installs</dt><dd><Metric value={selectedMetrics?.installs} /></dd></div>
        <div><dt><GitHubStars label="GitHub repository stars" /></dt><dd><Metric value={selectedMetrics?.stars} /></dd></div>
      </dl>}
    </div>

    {error && <Notice error title="Installed skills need attention" detail={error} />}
    {loading && <p role="status" className="quiet">Loading installation details…</p>}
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
      {outcome && outcome.folderUri === folderUri && <MutationResult outcome={{ ...outcome, other: remainingInstall }}
        onView={choose} onDismiss={() => setOutcome(undefined)} />}
      {data[kind].error && <Notice error title="Could not load installed skills" detail={data[kind].error} />}
      {!inventory && !data[kind].error && <p role="status" className="quiet">Loading installed skills…</p>}
      {inventory && updatesOnly && !check && <p role="status" className="quiet">Checking for updates…</p>}
      {upToDate && <h3>All installed skills are up to date.</h3>}
      {!upToDate && rows?.length === 0 && (!updatesOnly || check && check.status !== "unavailable") && <EmptyState
        title={updatesOnly ? "No updates in this view" : filter === "all" ? "No installed skills in this scope" : "No installed skills for this agent"}
        detail={filter === "all" || updatesOnly ? undefined : "Choose another agent or clear the filter."} />}
      {!!rows?.length && <div className="installed-table-scroll">
        <table className="installed-table" aria-label="Installed skills">
          <colgroup><col className="installed-col-skill" /><col className="installed-col-installs" />
            <col className="installed-col-stars" /><col className="installed-col-scope" /><col className="installed-col-agent" />
            <col className="installed-col-status" /><col /></colgroup>
          <thead><tr>{["Skill", "Installs", "GitHub stars", "Scope", "Agent", "Status", "Update"].map((label) =>
            <th key={label} scope="col">{label === "GitHub stars" ? <GitHubStars /> : label}</th>)}</tr></thead>
          <tbody>{rows.map((item) => {
            const counts = metrics[metricKey(item)];
            const entry = entries.get(item.name);
            return <tr key={item.name}>
              <th scope="row">
                <Button variant="ghost" className="installed-row-link" aria-label={`${item.name}, ${agentNames(item)}`}
                  disabled={mutating} onClick={() => choose(item)}>
                  <strong>{item.name}</strong><small>{item.source ?? "No upstream source"}</small>
                </Button>
              </th>
              <td className="installed-metric" data-column="Installs"><Metric value={counts?.installs} /></td>
              <td className="installed-metric" data-column="GitHub stars"><Metric value={counts?.stars} /></td>
              <td data-column="Scope">{scopeLabels[item.scope.kind]}</td>
              <td data-column="Agent">{agentNames(item)}</td>
              <td data-column="Status">{labels[item.status]}</td>
              <td data-column="Update">
                {pendingUpdate(entry) ?
                  <Button variant="outline" size="sm" disabled={busy || !canMutate(item)}
                    onClick={() => reviewUpdate(item, "inventory")}>Review update</Button>
                  : entry?.status === "unavailable" ?
                    <span className="quiet" title={entry.reason}>Unavailable</span> : <span className="quiet">—</span>}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      {updatesOnly && <div><Button variant="outline" onClick={() => { setUpdatesOnly(false); setOutcome(undefined); navigate(); }}>
        {upToDate ? "Back to Installed" : "Show all installed"}
      </Button></div>}
    </>}

    {view?.mode === "copies" && <div className="stack installed-copy-view">
      <div className="installed-table-scroll">
        <table className="installed-table installed-copy-table" aria-label="Installation scopes">
          <thead><tr>{["Scope", "Location", "Agent", "Status"].map((label) => <th key={label} scope="col">{label}</th>)}
            <th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{[view.item, otherInstallation].filter((copy): copy is InstalledSkill => !!copy)
            .sort((a, b) => scopeKinds.indexOf(a.scope.kind) - scopeKinds.indexOf(b.scope.kind)).map((copy) => <tr key={copy.scope.kind}>
              <th scope="row">
                <strong>{scopeLabels[copy.scope.kind]}</strong>
                <Button variant="link" className="installed-copy-link" disabled={busy}
                  onClick={() => navigate({ mode: "detail", item: copy, back: "copies" })}>
                  Inspect {copy.scope.kind} files
                </Button>
              </th>
              <td data-column="Location">{copy.path ?? "Location unavailable"}</td>
              <td data-column="Agent">{agentNames(copy)}</td>
              <td><Badge variant="secondary">{labels[copy.status]}</Badge></td>
              <td><Button variant="outline" disabled={busy || !canMutate(copy)}
                onClick={() => reviewRemove(copy, "copies")}>Remove</Button></td>
            </tr>)}</tbody>
        </table>
      </div>
      <div><Button variant="outline" onClick={() => navigate()}>Back to Installed</Button></div>
    </div>}

    {view?.mode === "detail" && <>
      <div className="controls">
        <Badge variant="secondary">{labels[view.item.status]}</Badge>
        {updated(view.item) && <Badge variant="outline">Update available</Badge>}
        {otherInstallation && view.back === "inventory" && <Button variant="link" size="sm"
          onClick={() => navigate({ mode: "copies", item: view.item, back: "inventory" })}>View both installations</Button>}
      </div>
      {view.item.status === "modified" && <LocalChanges />}
      {view.item.status === "untracked" && <Notice title="Updates need a tracked source" detail={selectedRef
        ? "Review the source installation to retry recording this skill."
        : "This skill has no tracked upstream source."} />}
      {view.item.path && <p className="quiet">{view.item.path}</p>}
      {hasFiles(view.item) && <div className="controls installed-file-controls">
        <label className="field">Installed files
          <select value={file} disabled={busy} onChange={(event) => setFile(event.target.value)}>
            <option value="SKILL.md">SKILL.md</option>
            {files?.item === view.item && files.paths.filter((entry) => entry.path !== "SKILL.md").map((entry) =>
              <option value={entry.path} key={entry.path}>{entry.path}</option>)}
          </select>
        </label>
        <Button variant="outline" disabled={busy} onClick={() => inspect(view.item, file, "detail")}>Inspect file</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void read(
          (signal) => request("openInstalled", { scope: view.item.scope, name: view.item.name, path: file }, signal), () => {},
        )}>Open in VS Code</Button>
      </div>}
      {selectedRef && <div className="controls">
        <Button variant="outline" onClick={() => onCatalog({ ref: selectedRef,
          ...(view.item.status === "untracked" ? { destinationHint: view.item.scope.kind } : {}),
        })}>{view.item.status === "untracked" ? "Review and retry" : "View source skill"}</Button>
        {!otherInstallation && data[opposite(view.item.scope.kind)].inventory && <Button variant="outline" onClick={() => onCatalog({
          ref: selectedRef, destinationHint: opposite(view.item.scope.kind),
          existingInstallation: { scope: view.item.scope, agents: view.item.agents },
        })}>{view.item.scope.kind === "workspace" ? "Install globally" : "Install in workspace"}</Button>}
      </div>}
      <div className="controls installed-file-controls">
        {updated(view.item) && <Button disabled={busy || !canMutate(view.item)}
          onClick={() => reviewUpdate(view.item, "detail")}>Review update</Button>}
        {view.item.agentIds.length > 1 && <label className="field">Remove from
          <select value={removeAgent} disabled={busy || !canMutate(view.item)} onChange={(event) => setRemoveAgent(event.target.value)}>
            <option value="all">Entire installation</option>
            {view.item.agentIds.map((id) => <option key={id} value={id}>{agentLabels(view.item, [id])}</option>)}
          </select>
        </label>}
        <Button variant="outline" disabled={busy || !canMutate(view.item)} onClick={() => reviewRemove(view.item, "detail", removeAgent)}>Review removal</Button>
      </div>
      <div><Button variant="outline" onClick={() => backFrom(view)}>{view.back === "copies" ? "Back to both installations" : "Back to Installed"}</Button></div>
    </>}

    {view?.mode === "file" && <>
      <p className="quiet installed-file-path">{view.item.path}/{view.path}</p>
      {view.content.kind === "text" ? <pre className="skill-document installed-file-document">{view.content.text}</pre>
        : <Notice title="Preview unavailable" detail="Open this file in VS Code to inspect it." />}
      <div className="controls installed-footer">
        <Button variant="outline" onClick={() => backFrom(view)}>{view.removal ? "Back to removal" : "Back to skill"}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void read(
          (signal) => request("openInstalled", { scope: view.item.scope, name: view.item.name, path: view.path }, signal), () => {},
        )}>Open in VS Code</Button>
      </div>
    </>}

    {view?.mode === "update" && <>
      {view.item.status === "modified" && <LocalChanges />}
      <UpdateComparison comparison={view.review.comparison} />
      <div className="controls installed-footer">
        <Button variant="outline" disabled={mutating} onClick={() => backFrom(view)}>
          {view.back === "inventory" ? updatesOnly ? "Back to updates" : "Back to Installed" : "Back to skill"}
        </Button>
        <Button disabled={busy || !canMutate(view.item)} onClick={() => void mutate(view)}>{mutating ? "Applying…" : "Apply update"}</Button>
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
        <Button variant="destructive" disabled={busy || !canMutate(view.item)} onClick={() => void mutate(view)}>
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

function MutationResult({ outcome, onView, onDismiss }: {
  outcome: Outcome;
  onView(item: InstalledSkill): void;
  onDismiss(): void;
}) {
  const { result, agentLinks, other } = outcome;
  const title = result.status === "removed" ? agentLinks ? "Agent links removed" : `${scopeLabels[result.scope.kind]} installation removed`
    : result.status === "updated" ? `${result.name} updated`
    : result.status === "tracking-failed" ? "Tracking could not be verified"
    : result.status === "failed" ? `Could not change ${result.name}` : `${result.name} was unchanged`;
  const detail = result.reason ?? (result.status === "removed" && other
    ? `${other.name} is still installed in the ${other.scope.kind} scope for ${agentNames(other)}.` : undefined);
  return <div className="stack">
    <Notice title={title} detail={detail} error={result.status === "failed" || result.status === "tracking-failed"} />
    {result.status === "removed" && other && <div className="controls">
      <Button onClick={() => onView(other)}>View remaining install</Button>
      <Button variant="outline" onClick={onDismiss}>Back to inventory</Button>
    </div>}
  </div>;
}
