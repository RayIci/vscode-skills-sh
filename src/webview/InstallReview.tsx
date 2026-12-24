import { Checkbox } from "@base-ui/react/checkbox";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { Check } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { AgentTarget, InstallReview as ReviewedInstall } from "../host/operations";
import type { InstallOutcome, Scope } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import type { RepositoryRecommendation } from "../shared/recommendations";
import { request } from "./bridge";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Button } from "./components/ui/button";
import { DialogDescription, DialogTitle } from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import { messageFor, Notice } from "./feedback";
import { InstallDialog } from "./InstallDialog";
import { RepositoryPicker } from "./RepositoryPicker";
import type { SkillSelection } from "./skill-types";

interface Props {
  skills: SkillSelection[];
  repository?: RepositoryRecommendation;
  folders: FolderInfo[];
  folder?: FolderInfo;
  trusted: boolean;
  onClose(): void;
  onInstalled(outcomes: InstallOutcome[]): void;
  onViewInstalled?(scope: Scope): void;
}

export function InstallReview({ skills, repository, folders, folder, trusted, onClose, onInstalled, onViewInstalled }: Props) {
  const [selectedSkills, setSelectedSkills] = useState(skills);
  const [choosing, setChoosing] = useState(!!repository);
  const [repositorySkills, setRepositorySkills] = useState<SkillSelection[]>();
  const onListed = useCallback((listed: SkillSelection[]) => {
    setRepositorySkills(listed);
    setSelectedSkills(listed);
  }, []);
  const skill = selectedSkills.length === 1 ? selectedSkills[0] : undefined;
  const [destination, setDestination] = useState<Scope["kind"]>(
    skill?.destinationHint === "global" || !folders.length ? "global" : "workspace",
  );
  const [folderUri, setFolderUri] = useState(folder?.uri ?? folders[0]?.uri ?? "");
  const [agents, setAgents] = useState<string[]>([]);
  const [review, setReview] = useState<ReviewedInstall>();
  const [outcomes, setOutcomes] = useState<InstallOutcome[]>();
  const [pending, setPending] = useState<"copy" | "review" | "install">();
  const [acceptReplacement, setAcceptReplacement] = useState(false);
  const [error, setError] = useState("");
  const [command, setCommand] = useState<{ text: string; agents: string[]; folderName?: string }>();
  const action = useRef<AbortController | undefined>(undefined);
  const copyButton = useRef<HTMLButtonElement>(null);
  const focusCopy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const folderSelectId = useId();
  const workspace = folders.find((item) => item.uri === folderUri);
  const target = destination === "workspace" ? workspace : undefined;
  const canInstall = destination === "global" || !!target && trusted;
  const agentFolder = target?.uri;
  const { targets, targetError, retry } = useAgentTargets(!choosing && (destination === "global" || !!target), agentFolder);
  const scope: Scope = destination === "global" ? { kind: "global" } : { kind: "workspace", folderUri };
  const selectedTargets = targets?.filter((agent) => agent.path !== null && agents.includes(agent.id)) ?? [];
  const canConfirm = canInstall && selectedTargets.length > 0 && selectedTargets.length === agents.length;
  const hasConflict = !!review?.conflicts.length;
  const busy = !!pending;
  const title = skill ? skill.title ?? skill.ref.name : `${selectedSkills.length} skills`;
  const existing = skill?.existingInstallation;
  const acrossScopes = existing && existing.scope.kind !== destination;
  const destinationLabel = destination === "global" ? "Global" : folderLabel(target, folders);
  const headingText = acrossScopes
    ? destination === "global" ? `Install ${title} globally` : `Install ${title} in workspace`
    : `Install ${title}`;

  useEffect(() => {
    setAgents([]);
    setReview(undefined);
    setAcceptReplacement(false);
    setCommand(undefined);
    setError("");
    return () => action.current?.abort();
  }, [destination, agentFolder, canInstall]);

  useEffect(() => () => action.current?.abort(), []);

  useEffect(() => {
    if (choosing) return;
    if (!command && !outcomes && focusCopy.current) {
      focusCopy.current = false;
      copyButton.current?.focus();
    } else {
      heading.current?.focus();
    }
  }, [choosing, command, outcomes]);

  function changeDestination(value: Scope["kind"][]) {
    const next = value[0];
    if (!next || next === destination) return;
    if (next === "workspace" && !workspace) setFolderUri(folder?.uri ?? folders[0]?.uri ?? "");
    setDestination(next);
  }

  function selectAgents(ids: string[]) {
    setAgents(ids);
    setReview(undefined);
    setAcceptReplacement(false);
    setError("");
  }

  async function run(kind: "copy" | "install") {
    if (!canConfirm || action.current || kind === "install" && hasConflict && !acceptReplacement) return;
    const controller = new AbortController();
    action.current = controller;
    setError("");
    setPending(kind === "copy" ? "copy" : review ? "install" : "review");
    try {
      const next = review ?? await request<ReviewedInstall>("reviewInstall", {
        scope, skills: selectedSkills.map(({ ref }) => ref), agentIds: agents, acceptReplacements: false,
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (next.conflicts.length && !acceptReplacement) {
        setReview(next);
        return;
      }
      if (kind === "copy") {
        const text = next.commands.join("\n");
        await request("copy", { text }, controller.signal);
        if (controller.signal.aborted) return;
        setCommand({ text, folderName: target?.name, agents: next.targets.map((agent) => agent.displayName) });
      } else {
        setPending("install");
        setReview(undefined);
        setAcceptReplacement(false);
        const result = await request<InstallOutcome[]>("install", { id: next.id, acceptReplacements: acceptReplacement });
        setOutcomes(result);
        onInstalled(result);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageFor(failure));
    } finally {
      action.current = undefined;
      setPending(undefined);
    }
  }

  if (choosing && repository) return <InstallDialog busy={false} size="compact" onClose={onClose}>
    <RepositoryPicker source={repository.repository} skills={repositorySkills} selection={selectedSkills}
      onListed={onListed} onSelection={setSelectedSkills} onContinue={() => setChoosing(false)} onClose={onClose} />
  </InstallDialog>;

  if (command) return <InstallDialog busy={busy} onClose={onClose}><section className="section install-review install-command">
    <BackButton onClick={() => {
      focusCopy.current = true;
      setCommand(undefined);
    }}>Back to install</BackButton>
    <header>
      <DialogTitle ref={heading} tabIndex={-1}>Install command</DialogTitle>
      <DialogDescription className="quiet">{[title, command.folderName ? `Workspace · ${command.folderName}` : "Global", ...command.agents].join(" · ")}</DialogDescription>
    </header>
    <Notice title="Command copied" detail={command.folderName ? `Run from the ${command.folderName} folder.` : "Run in a terminal on this machine."} />
    <pre aria-label="Install command" className="skill-document"><code>{command.text}</code></pre>
  </section></InstallDialog>;

  if (outcomes) {
    const successful = outcomes.find((item) => item.status === "installed" || item.status === "skipped");
    const failedNames = new Set(outcomes.filter((item) => item.status === "failed" || item.status === "tracking-failed").map(({ name }) => name));
    return <InstallDialog busy={busy} size="compact" onClose={onClose}><section className="section install-review">
      <header>
        <DialogTitle ref={heading} tabIndex={-1}>{successful && !failedNames.size ? "Installed" : "Install results"}</DialogTitle>
        <DialogDescription className="quiet">{destination === "global" ? "Global · this machine" : `Workspace · ${destinationLabel}`}</DialogDescription>
      </header>
      <OutcomeList outcomes={outcomes} />
      <footer className="install-actions">
        {!!failedNames.size && <Button variant="outline" onClick={() => {
          setSelectedSkills(selectedSkills.filter(({ ref }) => failedNames.has(ref.name)));
          setOutcomes(undefined);
        }}>Retry failed</Button>}
        {!failedNames.size && successful && onViewInstalled && <Button variant="outline" onClick={() => onViewInstalled(successful.scope)}>View Installed</Button>}
        <Button onClick={onClose}>Done</Button>
      </footer>
    </section></InstallDialog>;
  }

  return <InstallDialog busy={busy} onClose={onClose}><section className="section install-review">
    {repository && <BackButton disabled={busy} onClick={() => {
      setReview(undefined);
      setAcceptReplacement(false);
      setError("");
      setChoosing(true);
    }}>Back to skill selection</BackButton>}
    <header>
      <DialogTitle ref={heading} tabIndex={-1}>{headingText}</DialogTitle>
      <DialogDescription className="quiet">{acrossScopes ? "Select the agents for the new installation."
        : `Choose a destination and the agents that will use ${skill ? "this skill" : "these skills"}.`}</DialogDescription>
    </header>
    <div className="install-layout">
      <div className="install-fields">
        <div className="install-destination">
          <h3 id="install-destination-heading">Destination</h3>
          <ToggleGroup<Scope["kind"]> aria-labelledby="install-destination-heading" className="install-scope"
            value={[destination]} onValueChange={changeDestination} disabled={busy}>
            <Toggle value="workspace" disabled={!folders.length} render={<Button variant="secondary" />}>
              {existing?.scope.kind === "workspace" && existing.scope.folderUri === workspace?.uri ? "Workspace · Installed" : "Workspace"}
            </Toggle>
            <Toggle value="global" render={<Button variant="secondary" />}>
              {existing?.scope.kind === "global" ? "Global · Installed" : "Global"}
            </Toggle>
          </ToggleGroup>
          {destination === "workspace" ? <>
            {!!folders.length && <div className="field install-folder">
              <label htmlFor={folderSelectId} className="sr-only">Workspace folder</label>
              <select id={folderSelectId} value={folderUri} onChange={(event) => setFolderUri(event.target.value)} disabled={busy}>
                {!target && <option value={folderUri} disabled>Choose a workspace folder</option>}
                {folders.map((item) => <option key={item.uri} value={item.uri}>{folderLabel(item, folders)}</option>)}
              </select>
            </div>}
            {!target ? <Notice error title="Workspace folder is no longer open" detail="Choose a destination again." /> :
              !trusted && <Notice title="Workspace is in Restricted Mode" detail="Trust this folder to install a workspace skill." />}
          </> : <p className="quiet">{folders.length ? "Available across projects on this machine." : "Open a folder first to install in a workspace."}</p>}
        </div>
        {(destination === "global" || target) && <AgentChoices key={destination + folderUri} targets={targets} error={targetError} retry={retry}
          agents={agents} onChange={selectAgents} disabled={busy || !canInstall} compact />}
      </div>
      <article className="install-summary">
        <h3>Install summary</h3>
        <ul className="install-skills" aria-label="Skills to install">
          {selectedSkills.map(({ title, ref }) => <li className="install-skill" key={ref.name}>
            <strong>{title ?? ref.name}</strong><small>{ref.sourceId}</small>
          </li>)}
        </ul>
        <dl className="summary-list">
          <dt>Destination</dt><dd>{destinationLabel}</dd>
          <dt>Agents</dt><dd>{selectedTargets.map((agent) => agent.displayName).join(", ") || "Select an agent"}</dd>
          <dt>Lockfile</dt><dd>{destination === "global" ? "Skills global lock" : <code>skills-lock.json</code>}</dd>
          {acrossScopes && <><dt>Existing install</dt><dd>{[existing.scope.kind === "global" ? "Global" : "Workspace", ...existing.agents].join(" · ")}</dd></>}
        </dl>
        <p className="quiet">{acrossScopes ? "This adds a second installation. The skill will be available in both destinations." :
          `The Skills CLI will record the selected ${skill ? "skill" : "skills"} in the lockfile.`}</p>
        {review?.conflicts.map((entry) => <Notice key={entry.skill.name} error
          title={entry.reason === "modified" ? `${entry.skill.name} has local changes` : `${entry.skill.name} is installed from a different source`}
          detail={entry.installedSource ?? "The source of the existing installation is unavailable."} />)}
        {hasConflict && <label className="install-replacement">
          <Checkbox.Root className="install-checkbox" disabled={busy} checked={acceptReplacement} onCheckedChange={setAcceptReplacement}>
            <Checkbox.Indicator><Check aria-hidden="true" /></Checkbox.Indicator>
          </Checkbox.Root>
          {review?.conflicts.length === 1 ? "Replace the existing installation" : "Replace the conflicting installations"}
        </label>}
        {error && <Notice error title="Installation needs attention" detail={error} />}
      </article>
    </div>
    <footer className="install-actions">
      <Button className="install-cancel" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="secondary" ref={copyButton} disabled={busy || !canConfirm || hasConflict && !acceptReplacement}
        onClick={() => void run("copy")}>{pending === "copy" ? "Copying…" : "Copy command"}</Button>
      <Button aria-busy={pending === "review" || pending === "install"} disabled={busy || !canConfirm || hasConflict && !acceptReplacement}
        onClick={() => void run("install")}>
        {pending === "review" ? "Preparing…" : pending === "install" ? "Installing…" : "Confirm install"}
      </Button>
    </footer>
  </section></InstallDialog>;
}

function folderLabel(folder: FolderInfo | undefined, folders: FolderInfo[]) {
  if (!folder) return "Folder unavailable";
  return folders.some((item) => item.name === folder.name && item.uri !== folder.uri) ? folder.displayPath : folder.name;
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

function useAgentTargets(enabled: boolean, folderUri?: string) {
  const [data, setData] = useState<{ folderUri?: string; targets?: AgentTarget[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setData(undefined);
    if (!enabled) return;
    const controller = new AbortController();
    const scope: Scope = folderUri ? { kind: "workspace", folderUri } : { kind: "global" };
    void request<AgentTarget[]>("agents", { scope }, controller.signal).then(
      (targets) => { if (!controller.signal.aborted) setData({ folderUri, targets }); },
      (failure) => { if (!controller.signal.aborted) setData({ folderUri, error: messageFor(failure) }); },
    );
    return () => controller.abort();
  }, [enabled, folderUri, attempt]);

  const current = data?.folderUri === folderUri ? data : undefined;
  return { targets: current?.targets, targetError: current?.error, retry: () => setAttempt((value) => value + 1) };
}

interface AgentPickerProps {
  agents: string[];
  onChange(agents: string[]): void;
  disabled?: boolean;
}

export function AgentPicker({ scope, ...props }: AgentPickerProps & { scope: Scope }) {
  const { targets, targetError, retry } = useAgentTargets(true, scope.kind === "workspace" ? scope.folderUri : undefined);
  return <AgentChoices {...props} targets={targets} error={targetError} retry={retry} />;
}

function AgentChoices({ targets, agents, onChange, disabled, error, retry, compact }: AgentPickerProps & {
  targets?: AgentTarget[];
  error?: string;
  retry(): void;
  compact?: boolean;
}) {
  const [query, setQuery] = useState("");
  const descriptionId = useId();
  const items = targets?.filter((target) => target.displayName.toLowerCase().includes(query.trim().toLowerCase()));
  return <fieldset className="install-agent-field" aria-busy={!targets && !error}>
    <legend>Agents</legend>
    {error ? <div className="stack">
      <Notice error title="Agent list unavailable" detail={error} />
      <Button variant="outline" type="button" className="justify-self-start" disabled={disabled} onClick={retry}>Retry</Button>
    </div> : !targets ? <LoadingPlaceholder label="Loading agents" kind="form" /> : <>
      {(!compact || targets.length > 6) && <Input aria-label="Filter agents" type="search" placeholder="Filter agents" value={query}
        onChange={(event) => setQuery(event.target.value)} />}
      <div className="install-agent-options">
        {items?.map((target) => <label className="install-agent" key={target.id}>
          <Checkbox.Root className="install-checkbox" checked={agents.includes(target.id)} disabled={disabled || target.path === null}
            aria-label={target.displayName} aria-describedby={`${descriptionId}-${target.id}`} onCheckedChange={(checked) => onChange(checked
              ? [...agents, target.id] : agents.filter((id) => id !== target.id))}>
            <Checkbox.Indicator><Check aria-hidden="true" /></Checkbox.Indicator>
          </Checkbox.Root>
          <span>{target.displayName}</span>
          <small id={`${descriptionId}-${target.id}`}>{target.path === null ? "Unavailable in this scope" :
            target.sharedWith.length ? "Shared agent skills directory" : "Agent skills directory"}</small>
        </label>)}
        {!items?.length && <p className="quiet">{query.trim() ? "No matching agents" : "No agents available"}</p>}
      </div>
    </>}
  </fieldset>;
}

export function OutcomeList({ outcomes }: { outcomes: InstallOutcome[] }) {
  return <ul className="rows operation-outcome" aria-label="Installation results">
    {outcomes.map((item) => (
      <li className="skill-row" key={item.name}>
        <span className="row-primary"><strong>{item.name}</strong><small>{item.reason}</small></span>
        <span>{item.status === "tracking-failed" ? "Files installed · tracking missing" : item.status[0]?.toUpperCase() + item.status.slice(1)}</span>
      </li>
    ))}
  </ul>;
}
