import { useEffect, useRef, useState } from "react";
import type { AgentTarget, MutationOutcome, RemoveReview, UpdateReview } from "../host/operations";
import type { PreviewFile, PreviewFileContent } from "../host/preview";
import type { InstalledSkill, Scope, UpdateCheck } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { EmptyState, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";

interface Props {
  active: boolean;
  folder?: FolderInfo;
  trusted: boolean;
  updates?: { scope: "workspace" | "global"; key: number };
  inventoryEpoch: number;
  onCounts: React.Dispatch<React.SetStateAction<{ workspace: number; global: number }>>;
  onCatalog(skill: SkillSelection): void;
  onChange(): void;
}

const labels = {
  tracked: "Installed", untracked: "Untracked", modified: "Local changes", missing: "Files missing",
};

export function Installed({ active, folder, trusted, updates, inventoryEpoch, onCounts, onCatalog, onChange }: Props) {
  const [destination, setDestination] = useState<"workspace" | "global">("workspace");
  const [filter, setFilter] = useState("all");
  const [updatesOnly, setUpdatesOnly] = useState(false);
  const [inventory, setInventory] = useState<InstalledSkill[]>();
  const [other, setOther] = useState<InstalledSkill[]>([]);
  const [targets, setTargets] = useState<AgentTarget[]>([]);
  const [checked, setChecked] = useState<UpdateCheck>();
  const [selected, setSelected] = useState<InstalledSkill>();
  const [preview, setPreview] = useState<PreviewFileContent>();
  const [file, setFile] = useState("SKILL.md");
  const [files, setFiles] = useState<PreviewFile[]>();
  const [update, setUpdate] = useState<UpdateReview>();
  const [removal, setRemoval] = useState<RemoveReview>();
  const [removeAgent, setRemoveAgent] = useState("all");
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<MutationOutcome>();
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const workspace = destination === "workspace" && !!folder;
  const folderUri = folder?.uri;
  const kind = workspace ? "workspace" : "global";
  const scope: Scope = workspace ? { kind: "workspace", folderUri: folder!.uri } : { kind: "global" };
  const canMutate = !workspace || trusted;
  const selectedInScope = selected && selected.scope.kind === scope.kind &&
    (selected.scope.kind !== "workspace" || scope.kind === "workspace" && selected.scope.folderUri === scope.folderUri);
  const selectionKey = JSON.stringify([kind, folderUri, selected?.name, removeAgent]);
  const latestSelection = useRef(selectionKey);
  latestSelection.current = selectionKey;

  useEffect(() => {
    if (!selectedInScope || !selected?.path) return;
    const controller = new AbortController();
    const chosen: Scope = kind === "workspace" && folderUri ? { kind: "workspace", folderUri } : { kind: "global" };
    setFiles(undefined);
    void request<PreviewFile[]>("inventoryFiles", { scope: chosen, name: selected.name }, controller.signal)
      .then(setFiles, (failure) => { if (!controller.signal.aborted) setError(messageFor(failure)); });
    return () => controller.abort();
  }, [selected, selectedInScope, kind, folderUri]);

  useEffect(() => {
    if (!updates) return;
    setDestination(updates.scope);
    setUpdatesOnly(true);
    clearSelection();
  }, [updates]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const chosen: Scope = kind === "workspace" && folderUri ? { kind: "workspace", folderUri } : { kind: "global" };
    const otherScope: Scope = chosen.kind === "global" && folderUri
      ? { kind: "workspace", folderUri } : { kind: "global" };
    setInventory(undefined);
    setOther([]);
    setError("");
    clearSelection();
    void request<InstalledSkill[]>("inventory", { scope: chosen }, controller.signal)
      .then(setInventory, (failure) => { if (!controller.signal.aborted) setError(messageFor(failure)); });
    if (otherScope.kind !== chosen.kind) {
      void request<InstalledSkill[]>("inventory", { scope: otherScope }, controller.signal).then(setOther, () => {});
    }
    void request<AgentTarget[]>("agents", { scope: chosen }, controller.signal).then(setTargets, () => {});
    return () => controller.abort();
  }, [active, kind, folderUri, inventoryEpoch]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const chosen: Scope = kind === "workspace" && folderUri ? { kind: "workspace", folderUri } : { kind: "global" };
    void runCheck(chosen, false, controller.signal);
    if (chosen.kind === "workspace") void runCheck({ kind: "global" }, true, controller.signal);
    if (chosen.kind === "global" && folderUri) {
      void runCheck({ kind: "workspace", folderUri }, true, controller.signal);
    }
    return () => controller.abort();
  }, [active, kind, folderUri, inventoryEpoch]);

  async function runCheck(chosen: Scope, countOnly: boolean, signal?: AbortSignal) {
    if (!countOnly) { setChecking(true); setChecked(undefined); }
    try {
      const result = await request<UpdateCheck>("check", { scope: chosen }, signal);
      if (signal?.aborted) return;
      const count = result.entries.filter((entry) => entry.updateAvailable || entry.status === "update").length;
      onCounts((previous) => ({ ...previous, [chosen.kind]: count }));
      if (!countOnly) setChecked(result);
    } catch (failure) {
      if (!countOnly && !signal?.aborted) setChecked({ status: "unavailable", entries: [], diagnostics: messageFor(failure) });
    } finally {
      if (!countOnly && !signal?.aborted) setChecking(false);
    }
  }

  function clearSelection() {
    setSelected(undefined);
    setPreview(undefined);
    setFiles(undefined);
    setUpdate(undefined);
    setRemoval(undefined);
    setRemoveAgent("all");
  }

  function choose(item: InstalledSkill) {
    clearSelection();
    setOutcome(undefined);
    setSelected(item);
    setFile("SKILL.md");
  }

  async function loadFile() {
    if (!selected || !selectedInScope) return;
    const original = selectionKey;
    setError("");
    setLoading(true);
    try {
      const content = await request<PreviewFileContent>("readInstalled", { scope, name: selected.name, path: file });
      if (latestSelection.current === original) setPreview(content);
    } catch (failure) {
      if (latestSelection.current === original) setError(messageFor(failure));
    } finally { setLoading(false); }
  }

  async function openReview(type: "reviewUpdate" | "reviewRemove") {
    if (!selected || !selectedInScope) return;
    const original = selectionKey;
    setLoading(true);
    setError("");
    try {
      if (type === "reviewUpdate") {
        const review = await request<UpdateReview>(type, { scope, name: selected.name });
        if (latestSelection.current !== original) return;
        setUpdate(review);
        setRemoval(undefined);
      } else {
        const review = await request<RemoveReview>(type, { scope, name: selected.name, agentIds: removeAgent === "all" ? undefined : [removeAgent] });
        if (latestSelection.current !== original) return;
        setRemoval(review);
        setUpdate(undefined);
      }
    } catch (failure) {
      if (latestSelection.current === original) setError(messageFor(failure));
    }
    finally { setLoading(false); }
  }

  async function mutate(name: "update" | "remove", id: string) {
    setLoading(true);
    setError("");
    try {
      const result = await request<MutationOutcome>(name, { id });
      setOutcome(result);
      clearSelection();
      onChange();
    } catch (failure) { setError(messageFor(failure)); }
    finally { setLoading(false); }
  }

  const available = new Set(checked?.entries.filter((entry) => entry.updateAvailable || entry.status === "update").map((entry) => entry.name));
  const rows = inventory?.filter((item) => (filter === "all" || item.agentIds.includes(filter)) && (!updatesOnly || available.has(item.name)));
  const upstream = selected?.sourceUrl ?? (selected?.sourceType === "github" && selected.source
    ? `https://github.com/${selected.source}.git` : undefined);
  const builtRef = selected && upstream ? {
    sourceId: selected.source ?? upstream, source: upstream,
    name: selected.renamedFrom ?? selected.name, ref: selected.lockEntry?.ref, path: selected.lockEntry?.skillPath,
  } : undefined;
  const hasTwin = selected && other.some((item) => item.name === selected.name && item.status !== "missing");

  return <section className="section" aria-labelledby="installed-heading">
    <div className="section-header">
      <div><h2 id="installed-heading">Installed</h2><p className="quiet">{workspace ? `Workspace · ${folder!.name}` : "Global · this machine"}</p></div>
      <Button variant="outline" disabled={checking} onClick={() => void runCheck(scope, false)}>{checking ? "Checking…" : "Check for updates"}</Button>
    </div>
    {!folder && <Notice title="No workspace open" detail="Open a folder to manage workspace skills. Your global skills are available here." />}
    {workspace && !trusted && <Notice title="Workspace is in Restricted Mode" detail="Trust this folder to change its installed skills." />}
    <div className="controls">
      <Button size="sm" variant={workspace ? "secondary" : "outline"} disabled={!folder || loading} onClick={() => { setDestination("workspace"); setFilter("all"); setUpdatesOnly(false); }}>Workspace</Button>
      <Button size="sm" variant={!workspace ? "secondary" : "outline"} disabled={loading} onClick={() => { setDestination("global"); setFilter("all"); setUpdatesOnly(false); }}>Global</Button>
      <label className="field sr-filter"><span className="sr-only">Agent filter</span>
        <select aria-label="Agent filter" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="all">All agents</option>
          {targets.map((target) => <option key={target.id} value={target.id}>{target.displayName}</option>)}
        </select>
      </label>
      <label className="selection">
        <input type="checkbox" checked={updatesOnly} onChange={(event) => setUpdatesOnly(event.target.checked)} /> Updates only
      </label>
    </div>
    {checked?.status === "unavailable" && <Notice title="Update check unavailable" detail="Try again or inspect the installed files." />}
    {error && <Notice error title="Installed skills need attention" detail={error} />}
    {outcome && <Notice title={`${outcome.name} · ${outcome.status}`} detail={outcome.reason} error={outcome.status === "failed" || outcome.status === "tracking-failed"} />}
    {!inventory && !error && <p role="status" className="quiet">Loading installed skills…</p>}
    {inventory && rows?.length === 0 && <EmptyState title={updatesOnly ? "No updates in this view" : "No installed skills in this view"} detail="Change the scope or agent filter to see other skills." />}
    {!!rows?.length && <div className="split">
      <ul className="rows" aria-label="Installed skills">
        {rows.map((item) => <li key={item.name}>
          <button className="skill-row" aria-pressed={selected === item} type="button" disabled={loading} onClick={() => choose(item)}>
            <span className="row-primary"><strong>{item.name}</strong><small>{item.source ?? "No upstream source"}</small></span>
            <span className="quiet">{item.agents.length ? item.agents.join(", ") : "Shared or undetected"}</span>
            <Badge variant={available.has(item.name) ? "secondary" : "outline"}>{available.has(item.name) ? "Update available" : labels[item.status]}</Badge>
          </button>
        </li>)}
      </ul>
      {selected && selectedInScope && <article className="detail">
        <h3>{selected.name}</h3>
        <p className="quiet">{selected.agents.join(", ") || "Shared skills directory"}{hasTwin ? " · Also installed in the other scope" : ""}</p>
        <span className="quiet">{selected.path}</span>
        {selected.status === "modified" && <Notice title="Local changes" detail="Review your local edits before updating or removing this copy." />}
        {selected.path && <div className="stack">
          <label className="field">Installed files
            <select value={file} disabled={loading} onChange={(event) => {
              setFile(event.target.value); setPreview(undefined);
            }}>
              <option value="SKILL.md">SKILL.md</option>
              {files?.filter((entry) => entry.path !== "SKILL.md").map((entry) => (
                <option value={entry.path} key={entry.path}>{entry.path}</option>
              ))}
            </select>
          </label>
          <div className="controls">
            <Button variant="outline" disabled={loading} onClick={() => void loadFile()}>Inspect file</Button>
            <Button variant="ghost" onClick={() => void request("openInstalled", { scope, name: selected.name, path: file }).catch((failure) => setError(messageFor(failure)))}>Open in VS Code</Button>
          </div>
          {preview && (preview.kind === "text" ? <pre className="skill-document">{preview.text}</pre> : <p className="quiet">This file cannot be previewed.</p>)}
        </div>}
        {builtRef && <div className="controls">
          <Button variant="outline" onClick={() => onCatalog({ ref: builtRef })}>View source skill</Button>
          {!hasTwin && (workspace || folder) && <Button variant="outline" onClick={() => onCatalog({
            ref: builtRef, destinationHint: workspace ? "global" : "workspace",
          })}>{workspace ? "Install globally" : "Install in workspace"}</Button>}
        </div>}
        <div className="controls">
          {available.has(selected.name) && <Button disabled={loading || !canMutate} onClick={() => void openReview("reviewUpdate")}>Review update</Button>}
          {selected.agentIds.length > 1 && <label className="field">Remove from
            <select value={removeAgent} onChange={(event) => { setRemoveAgent(event.target.value); setRemoval(undefined); }}>
              <option value="all">Entire installation</option>
              {selected.agentIds.map((id) => <option key={id} value={id}>{targets.find((target) => target.id === id)?.displayName ?? id}</option>)}
            </select>
          </label>}
          <Button variant="outline" disabled={loading || !canMutate} onClick={() => void openReview("reviewRemove")}>Review removal</Button>
        </div>
        {update && <div className="stack">
          <h4>Update preview</h4>
          {update.comparison.status === "available" ? <>
            <p className="quiet">Upstream revision {update.comparison.revision.slice(0, 12)}</p>
            <p>{update.comparison.added.length} added · {update.comparison.changed.length} changed · {update.comparison.removed.length} removed</p>
            {(["added", "changed", "removed"] as const).map((status) => update.comparison.status === "available" && update.comparison[status].map((path) => (
              <span className="quiet" key={status + path}>{status}: {path}</span>
            )))}
            <div className="diff" aria-label="SKILL.md before and after">
              <div className="stack"><strong>Installed</strong><pre className="skill-document">{update.comparison.before}</pre></div>
              <div className="stack"><strong>Upstream</strong><pre className="skill-document">{update.comparison.after}</pre></div>
            </div>
          </> : <Notice title="Update preview unavailable" detail={update.comparison.reason} />}
          <div className="controls"><Button variant="ghost" onClick={() => setUpdate(undefined)}>Cancel</Button>
            <Button disabled={loading} onClick={() => void mutate("update", update.id)}>Apply update</Button></div>
        </div>}
        {removal && <div className="stack">
          <h4>{removal.effective === "agents" ? "Remove agent links" : `Remove ${workspace ? "workspace" : "global"} copy`}</h4>
          <p>{removal.reason ?? (hasTwin ? "The other scope will remain installed." : "Review the destination before confirming.")}</p>
          {removal.retainedAgentIds.length > 0 && <p className="quiet">Retained readers · {removal.retainedAgentIds.join(", ")}</p>}
          <div className="controls"><Button variant="ghost" onClick={() => setRemoval(undefined)}>Cancel</Button>
            <Button variant="destructive" disabled={loading} onClick={() => void mutate("remove", removal.id)}>Confirm removal</Button></div>
        </div>}
      </article>}
    </div>}
  </section>;
}
