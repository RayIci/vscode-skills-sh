import { useEffect, useState } from "react";
import type { AgentTarget, InstallReview as ReviewedInstall } from "../host/operations";
import type { InstallOutcome, Scope } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";

interface Props {
  skill: SkillSelection;
  folders: FolderInfo[];
  folder?: FolderInfo;
  trusted: boolean;
  onBack(): void;
  onInstalled(): void;
}

export function InstallReview({ skill, folders, folder, trusted, onBack, onInstalled }: Props) {
  const [destination, setDestination] = useState(skill.destinationHint === "global" ? "global" : folder?.uri ?? "global");
  const [agents, setAgents] = useState<string[]>([]);
  const [review, setReview] = useState<ReviewedInstall>();
  const [outcomes, setOutcomes] = useState<InstallOutcome[]>();
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const target = folders.find((item) => item.uri === destination);
  const scope: Scope = destination === "global" || !target
    ? { kind: "global" } : { kind: "workspace", folderUri: target.uri };

  function reset(nextDestination: string) {
    setDestination(nextDestination);
    setAgents([]);
    setReview(undefined);
    setError("");
    setCopied(false);
    setConflict(false);
  }

  async function prepare(accepted: boolean) {
    return request<ReviewedInstall>("reviewInstall", {
      scope, skills: [skill.ref], agentIds: agents, acceptReplacements: accepted,
    });
  }

  async function startReview() {
    setError("");
    setBusy(true);
    try { setReview(await prepare(false)); }
    catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!review) return;
    setError("");
    setBusy(true);
    try {
      const result = await request<InstallOutcome[]>("install", { id: review.id, acceptReplacements: conflict });
      setOutcomes(result);
      onInstalled();
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  return <section className="section" aria-labelledby="install-heading">
    <div className="section-header">
      <div><h2 id="install-heading">Install {skill.title ?? skill.ref.name}</h2>
        <p className="quiet">{skill.ref.sourceId}</p></div>
      <Button variant="ghost" onClick={onBack} disabled={busy}>Back to skill</Button>
    </div>
    {error && <Notice error title="Installation needs attention" detail={error} />}
    {!target && destination !== "global" && <Notice error title="Workspace folder is no longer open" detail="Choose a destination again." />}
    {scope.kind === "workspace" && !trusted && <Notice title="Workspace is in Restricted Mode" detail="Trust this folder to install a workspace skill." />}
    {outcomes ? (
      <OutcomeList outcomes={outcomes} />
    ) : <div className="split">
      <div className="stack">
        <DestinationField folders={folders} value={destination} onChange={reset} disabled={busy} />
        <AgentPicker key={destination} scope={scope} agents={agents} onChange={(ids) => {
          setAgents(ids); setReview(undefined); setConflict(false); setCopied(false);
        }} disabled={busy} />
      </div>
      <article className="detail">
        <h3>Install summary</h3>
        <dl className="summary-list">
          <dt>Skill</dt><dd>{skill.ref.name}</dd>
          <dt>Destination</dt><dd>{destination === "global" ? "Global" : target?.name ?? "Folder unavailable"}</dd>
          <dt>Agents</dt><dd>{review?.targets.map((agent) => agent.displayName).join(", ") || agents.join(", ") || "Choose agents"}</dd>
          <dt>Lockfile</dt><dd>{destination === "global" ? "Skills global lock" : "skills-lock.json"}</dd>
        </dl>
        {review?.conflicts.length ? <>
          <Notice error title="A different source is already installed" detail="Review the selected scope before replacing its current copy." />
          <ul>{review.conflicts.map((entry) => <li key={entry.skill.name}>{entry.skill.name}: {entry.installedSource ?? "Unknown source"}</li>)}</ul>
          <label className="selection"><input type="checkbox" checked={conflict} onChange={(event) => setConflict(event.target.checked)} />Replace the selected installation</label>
        </> : null}
        <div className="controls">
          {review ? <>
            <Button variant="outline" disabled={busy} onClick={async () => {
              try {
                await request("copy", { text: review.commands.join("\n") });
                setCopied(true);
              } catch (failure) { setError(messageFor(failure)); }
            }}>Copy command</Button>
            <Button disabled={busy || destination !== "global" && (!target || !trusted) || (!!review.conflicts.length && !conflict)} onClick={() => void confirm()}>
              {busy ? "Installing…" : "Confirm install"}
            </Button>
          </> : <Button disabled={busy || !agents.length || (destination !== "global" && (!target || !trusted))} onClick={() => void startReview()}>
            {busy ? "Preparing…" : "Review installation"}
          </Button>}
        </div>
        {copied && <p role="status">Command copied{target ? ` · Run it from ${target.name}` : ""}.</p>}
      </article>
    </div>}
  </section>;
}

export function DestinationField({ folders, value, onChange, disabled }: {
  folders: FolderInfo[];
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
}) {
  const duplicate = (name: string) => folders.filter((item) => item.name === name).length > 1;
  return <label className="field">Destination
    <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
      <option value="global">Global · this machine</option>
      {!folders.length && <option disabled>Workspace · open a folder first</option>}
      {folders.map((item) => <option key={item.uri} value={item.uri}>
        Workspace · {duplicate(item.name) ? item.displayPath : item.name}
      </option>)}
    </select>
  </label>;
}

export function AgentPicker({ scope, agents, onChange, disabled }: {
  scope: Scope;
  agents: string[];
  onChange(agents: string[]): void;
  disabled?: boolean;
}) {
  const [targets, setTargets] = useState<AgentTarget[]>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const folderUri = scope.kind === "workspace" ? scope.folderUri : undefined;
  useEffect(() => {
    const controller = new AbortController();
    setTargets(undefined);
    setError("");
    void request<AgentTarget[]>("agents", { scope: folderUri ? { kind: "workspace", folderUri } : { kind: "global" } }, controller.signal)
      .then(setTargets, (failure) => { if (!controller.signal.aborted) setError(messageFor(failure)); });
    return () => controller.abort();
  }, [folderUri, retry]);

  const items = targets?.filter((target) => target.displayName.toLowerCase().includes(query.toLowerCase()));
  return <fieldset className="stack mt-3">
    <legend className="font-semibold mb-2">Agents</legend>
    {error ? <div className="stack">
      <Notice error title="Agent list unavailable" detail={error} />
      <Button variant="outline" type="button" onClick={() => setRetry((value) => value + 1)}>Retry</Button>
    </div> : !targets ? <p className="quiet" role="status">Loading agents…</p> : <>
      <Input aria-label="Filter agents" type="search" placeholder="Filter agents" value={query}
        onChange={(event) => setQuery(event.target.value)} />
      <div className="agent-options">
        {items?.map((target) => <label className="detail selection" key={target.id}>
          <input type="checkbox" checked={agents.includes(target.id)} disabled={disabled || target.path === null} onChange={(event) => {
            if (event.target.checked) onChange([...agents, target.id]);
            else onChange(agents.filter((id) => id !== target.id));
          }} />
          <span>{target.displayName}</span>
          <small>{target.path === null ? "Unavailable in this scope" : target.sharedWith.length ? "Shared skills directory" : "Agent skills directory"}</small>
        </label>)}
        {!items?.length && <p className="quiet">No matching agents</p>}
      </div>
    </>}
  </fieldset>;
}

export function OutcomeList({ outcomes }: { outcomes: InstallOutcome[] }) {
  return <ul className="rows" aria-label="Installation results">
    {outcomes.map((item) => (
      <li className="skill-row" key={item.name}>
        <span className="row-primary"><strong>{item.name}</strong><small>{item.reason}</small></span>
        <span>{item.status === "tracking-failed" ? "Files installed · tracking missing" : item.status[0]?.toUpperCase() + item.status.slice(1)}</span>
      </li>
    ))}
  </ul>;
}
