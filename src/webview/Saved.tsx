import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CollectionPreview, CollectionResult } from "../host/collections";
import type { InstallReview } from "../host/operations";
import type { RepositoryRef, SavedAction, SavedCollection, SavedEntry, SavedState } from "../host/saved";
import type { Scope, SkillRef } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { DialogDescription, DialogTitle } from "./components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader } from "./components/ui/empty";
import { Input } from "./components/ui/input";
import { EmptyState, messageFor, Notice } from "./feedback";
import { AgentPicker } from "./InstallReview";
import { InstallDialog } from "./InstallDialog";
import type { SkillSelection } from "./skill-types";
import "./saved.css";

interface Props {
  active: boolean;
  folder?: FolderInfo;
  folders?: FolderInfo[];
  trusted: boolean;
  onCatalog(skill: SkillSelection): void;
  onInstalled(): void;
  onDiscover?(): void;
  onAddRepository?(): void;
}

interface BatchSource {
  title: string;
  id?: string;
  entries?: SavedEntry[];
}

export function Saved({ active, folder, folders, trusted, onCatalog, onInstalled, onDiscover, onAddRepository }: Props) {
  const [data, setData] = useState<SavedState>();
  const [collectionId, setCollectionId] = useState("");
  const [repository, setRepository] = useState<RepositoryRef>();
  const [mode, setMode] = useState<"create" | "edit" | "delete">();
  const [error, setError] = useState("");
  const [batch, setBatch] = useState<BatchSource>();
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [restoreHeading, setRestoreHeading] = useState(false);
  const pendingRead = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const pageOrigin = useRef<{ key: string; scroll: number }>(undefined);
  const batchOrigin = useRef<{ key: string; scroll: number }>(undefined);
  const editorOrigin = useRef<{ key: string; scroll: number }>(undefined);
  const collection = data?.collections.find((item) => item.id === collectionId);
  const empty = data && !data.favorites.length && !data.repositories.length && !data.collections.length;

  useEffect(() => {
    if (!active || saving.current) return;
    setError("");
    const controller = new AbortController();
    pendingRead.current = controller;
    void request<SavedState>("readSaved", undefined, controller.signal).then(
      (state) => { if (!controller.signal.aborted) setData(state); },
      (failure) => { if (!controller.signal.aborted) setError(messageFor(failure)); },
    );
    return () => controller.abort();
  }, [active, reload]);

  useEffect(() => {
    if (!active || mode || batch) return;
    function refreshAfterFocus() {
      if (!saving.current && !document.hidden) setReload((value) => value + 1);
    }
    window.addEventListener("focus", refreshAfterFocus);
    return () => window.removeEventListener("focus", refreshAfterFocus);
  }, [active, mode, batch]);

  async function save(action: SavedAction) {
    if (saving.current) return;
    pendingRead.current?.abort();
    saving.current = true;
    setError("");
    setBusy(true);
    try {
      setData(await request<SavedState>("save", action));
      if (action.type === "collection.delete") setCollectionId("");
      if (action.type === "repository.remove") setRepository(undefined);
      if (action.type === "collection.create" || action.type === "collection.delete" || action.type === "repository.remove") {
        setRestoreHeading(true);
      }
      setMode(undefined);
    } catch (failure) {
      setError(messageFor(failure));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function captureControl() {
    const target = document.activeElement;
    const key = target instanceof HTMLElement && target.dataset.savedControl;
    return key ? { key, scroll: window.scrollY } : undefined;
  }

  function restoreControl(origin?: { key: string; scroll: number }) {
    if (!origin) return;
    requestAnimationFrame(() => {
      window.scrollTo({ top: origin.scroll, behavior: "instant" });
      document.querySelector<HTMLElement>(`[data-saved-control="${CSS.escape(origin.key)}"]`)?.focus({ preventScroll: true });
    });
  }

  function launchBatch(source: BatchSource) {
    batchOrigin.current = captureControl();
    setBatch(source);
  }

  function openMode(value?: typeof mode) {
    setError("");
    if (value) editorOrigin.current = captureControl();
    else restoreControl(editorOrigin.current);
    setMode(value);
  }

  function backToSaved() {
    setRestoreHeading(true);
    setError("");
    setMode(undefined);
    setBatch(undefined);
    setRepository(undefined);
    setCollectionId("");
    restoreControl(pageOrigin.current);
  }

  const batchDialog = batch && <BatchInstall key={batch.id ?? batch.title} {...batch} folder={folder} folders={folders ?? (folder ? [folder] : [])}
    trusted={trusted} onClose={() => {
      setBatch(undefined);
      restoreControl(batchOrigin.current);
    }} onInstalled={onInstalled} />;

  const feedback = error && <Notice error title="Saved items need attention" detail={error} />;

  if (data && (mode === "create" || (mode === "edit" && collection))) {
    return <CollectionEditor data={data} collection={mode === "edit" ? collection : undefined} busy={busy}
      feedback={feedback} onCancel={() => openMode()} onSubmit={(name, entries) => void save(
        mode === "edit" && collection ? { type: "collection.rename", id: collection.id, name, entries }
          : { type: "collection.create", name, entries },
      )} />;
  }

  if (collection && mode === "delete") {
    return <section className="section saved-screen" aria-labelledby="saved-heading">
      <BackButton disabled={busy} onClick={() => openMode()}>Back to collection</BackButton>
      <SavedHeading title={`Delete ${collection.name}?`} description="This removes the collection from Saved." />
      <div className="saved-form saved-confirmation">
        {feedback}
        <Notice title="Collection entries" detail="The saved skills and repository bookmarks remain available in Saved." />
        <div className="saved-footer">
          <Button variant="outline" size="lg" disabled={busy} onClick={() => openMode()}>Cancel</Button>
          <Button variant="destructive" size="lg" disabled={busy}
            onClick={() => void save({ type: "collection.delete", id: collection.id })}>Delete collection</Button>
        </div>
      </div>
    </section>;
  }

  if (collection) {
    return <><section className="section saved-screen" aria-labelledby="saved-heading">
      <BackButton disabled={busy} onClick={backToSaved}>Back to Saved</BackButton>
      <SavedHeading title={collection.name} description="Saved skills and live repository bookmarks.">
        <Button variant="outline" size="lg" disabled={busy} data-saved-control="edit-collection" onClick={() => openMode("edit")}>Edit collection</Button>
        <Button size="lg" disabled={busy || !collection.entries.length}
          data-saved-control="install-collection" onClick={() => launchBatch({ id: collection.id, title: collection.name })}>Install all</Button>
      </SavedHeading>
      {feedback}
      {collection.entries.length ? <ul className="rows saved-entries" aria-label="Collection entries">
        {collection.entries.map((entry) => <li className="skill-row saved-entry" key={entryKey(entry)}>
          <span className="row-primary">
            <strong>{entryName(entry)}</strong>
            <small>{entry.kind === "skill" ? entry.skill.sourceId : "Resolve available skills at install time"}</small>
          </span>
          <Badge variant="secondary">{entry.kind === "skill" ? "Skill" : "Repository"}</Badge>
          {entry.kind === "skill" && <Button variant="outline" disabled={busy} aria-label={`Open ${entryName(entry)}`}
            onClick={() => onCatalog({ ref: entry.skill })}>Open</Button>}
          <Button variant="outline" disabled={busy}
            data-saved-control={`install-${entryKey(entry)}`} onClick={() => launchBatch({ title: entryName(entry), entries: [entry] })}>Install</Button>
          <Button variant="outline" disabled={busy}
            onClick={() => void save({ type: "collection.entry.remove", id: collection.id, entry })}>Remove entry</Button>
        </li>)}
      </ul> : <EmptyState title="This collection is empty" detail="Edit the collection to add favorite skills or repository bookmarks." />}
      <div className="saved-footer">
        <Button variant="outline" size="lg" disabled={busy} data-saved-control="delete-collection" onClick={() => openMode("delete")}>Delete collection</Button>
      </div>
    </section>{batchDialog}</>;
  }

  if (repository) return <><SavedRepository repository={repository} busy={busy} feedback={feedback} onBack={backToSaved}
    onRemove={() => void save({ type: "repository.remove", repository })} onCatalog={onCatalog}
    onInstall={() => launchBatch({ title: repository.sourceId, entries: [{ kind: "repository", repository }] })} />{batchDialog}</>;

  return <section className="section saved-screen" aria-labelledby="saved-heading">
    <SavedHeading title="Saved" focus={restoreHeading} description={empty ? undefined : "Return to favorite skills, saved repositories, and collections."}>
      {data && <Button variant="outline" size="lg" disabled={busy} data-saved-control="new-collection" onClick={() => openMode("create")}>New collection</Button>}
    </SavedHeading>
    {feedback}
    {!data && (error ? <Button variant="outline" className="justify-self-start" onClick={() => {
      setError("");
      setReload((value) => value + 1);
    }}>Retry loading Saved</Button> : <div className="saved-overview" aria-busy="true">
      <div className="saved-list"><LoadingPlaceholder label="Loading saved skills and collections" /></div>
      <div className="saved-list saved-collections"><LoadingPlaceholder rows={3} /></div>
    </div>)}
    {data && (empty ? <Empty className="saved-empty">
      <EmptyHeader>
        <h3>Nothing saved yet</h3>
        <EmptyDescription>Favorite skills or bookmark repositories to find them again and add them to collections.</EmptyDescription>
      </EmptyHeader>
      {(onDiscover || onAddRepository) && <EmptyContent>
        {onDiscover && <Button size="lg" onClick={onDiscover}>Discover skills</Button>}
        {onAddRepository && <Button variant="outline" size="lg" onClick={onAddRepository}>Add repository</Button>}
      </EmptyContent>}
    </Empty> : <div className="saved-overview">
      <div className="saved-list">
        <h3>Favorites</h3>
        {data.favorites.length ? <ul className="rows" aria-label="Favorites">
          {data.favorites.map((skill) => <li className="skill-row saved-entry" key={entryKey({ kind: "skill", skill })}>
            <Button variant="ghost" className="saved-row-link row-primary" onClick={() => onCatalog({ ref: skill })}>
              <strong>{skill.name}</strong><small>{skill.sourceId}</small>
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void save({ type: "favorite.remove", skill })}>Unfavorite</Button>
          </li>)}
        </ul> : <p className="quiet">No favorite skills yet.</p>}
      </div>
      <div className="saved-list">
        <h3>Repositories</h3>
        {data.repositories.length ? <ul className="saved-links" aria-label="Repositories">
            {data.repositories.map((item, index) => <li key={item.sourceId}>
              <Button variant="ghost" className="saved-row-link" disabled={busy} data-saved-control={`repository-${item.sourceId}`} onClick={() => {
                pageOrigin.current = captureControl(); setError(""); setRepository(item);
              }}>
                <strong>{item.sourceId}</strong>
              </Button>
              {index === 0 && <p className="quiet">Includes the skills available in the repository when you install.</p>}
            </li>)}
          </ul> : <p className="quiet">No repository bookmarks yet.</p>}
        <div className="saved-list saved-collections">
          <h3>Collections</h3>
          {data.collections.length ? <ul className="saved-links" aria-label="Collections">
            {data.collections.map((item) => <li key={item.id}>
              <Button variant="ghost" className="saved-row-link" disabled={busy} data-saved-control={`collection-${item.id}`} onClick={() => {
                pageOrigin.current = captureControl(); setError(""); setCollectionId(item.id);
              }}>
                <strong>{item.name}</strong><small>{collectionSummary(item.entries)}</small>
              </Button>
            </li>)}
          </ul> : <p className="quiet">No collections yet.</p>}
        </div>
      </div>
    </div>)}
  </section>;
}

function SavedHeading({ title, description, focus = true, dialog, children }: {
  title: string; description?: string; focus?: boolean; dialog?: boolean; children?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus();
  }, [focus, title]);

  return <div className="saved-heading">
    <div>{dialog ? <DialogTitle ref={heading} tabIndex={-1}>{title}</DialogTitle>
      : <h2 id="saved-heading" ref={heading} tabIndex={-1}>{title}</h2>}
    {description && (dialog ? <DialogDescription className="quiet">{description}</DialogDescription>
      : <p className="quiet">{description}</p>)}</div>
    {children && <div className="controls">{children}</div>}
  </div>;
}

function entryName(entry: SavedEntry) {
  return entry.kind === "skill" ? entry.skill.name : entry.repository.sourceId;
}

function entryKey(entry: SavedEntry) {
  return entry.kind === "skill" ? JSON.stringify([entry.skill.sourceId, entry.skill.ref ?? null, entry.skill.name])
    : JSON.stringify([entry.repository.sourceId]);
}

function collectionSummary(entries: SavedEntry[]) {
  const skills = entries.filter((entry) => entry.kind === "skill").length;
  const repositories = entries.length - skills;
  const labels = [
    skills ? `${skills} ${skills === 1 ? "skill" : "skills"}` : "",
    repositories ? `${repositories} ${repositories === 1 ? "repository" : "repositories"}` : "",
  ];
  return labels.filter(Boolean).join(" and ") || "Empty collection";
}

function CollectionEditor({ data, collection, busy, feedback, onCancel, onSubmit }: {
  data: SavedState;
  collection?: SavedCollection;
  busy: boolean;
  feedback: ReactNode;
  onCancel(): void;
  onSubmit(name: string, entries: SavedEntry[]): void;
}) {
  const [name, setName] = useState(collection?.name ?? "");
  const [included, setIncluded] = useState(() => new Set(collection?.entries.map(entryKey)));
  const options = new Map<string, SavedEntry>();
  for (const skill of data.favorites) options.set(entryKey({ kind: "skill", skill }), { kind: "skill", skill });
  for (const repository of data.repositories) options.set(entryKey({ kind: "repository", repository }), { kind: "repository", repository });
  for (const entry of collection?.entries ?? []) options.set(entryKey(entry), entry);

  return <section className="section saved-screen" aria-labelledby="saved-heading">
    <BackButton disabled={busy} onClick={onCancel}>{collection ? "Back to collection" : "Back to Saved"}</BackButton>
    <SavedHeading title={collection ? "Edit collection" : "New collection"} description="Choose a name and entries from Saved." focus={false} />
    <form className="saved-form" onSubmit={(event) => {
      event.preventDefault();
      if (!busy && name.trim()) {
        const entries = [...included].map((key) => options.get(key)).filter((entry) => entry !== undefined);
        onSubmit(name, entries);
      }
    }}>
      {feedback}
      <label className="field">Collection name
        <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} disabled={busy} />
      </label>
      <fieldset className="saved-choice-group" disabled={busy}>
        <legend>Include</legend>
        {!options.size && <p className="quiet">Favorite a skill or bookmark a repository to add it to this collection.</p>}
        {[...options].map(([key, entry]) => <label className="saved-choice" key={key}>
          <input type="checkbox" checked={included.has(key)} onChange={(event) => {
            const checked = event.currentTarget.checked;
            setIncluded((old) => {
              const next = new Set(old);
              if (checked) next.add(key);
              else next.delete(key);
              return next;
            });
          }} />
          <span>{entryName(entry)}</span>
          <small>{entry.kind === "skill" ? `Favorite skill · ${entry.skill.sourceId}` : "Live repository"}</small>
        </label>)}
      </fieldset>
      <div className="saved-footer">
        <Button type="button" variant="outline" size="lg" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="lg" disabled={busy || !name.trim()}>Save collection</Button>
      </div>
    </form>
  </section>;
}

function SavedRepository({ repository, busy, feedback, onBack, onRemove, onCatalog, onInstall }: {
  repository: RepositoryRef;
  busy: boolean;
  feedback: ReactNode;
  onBack(): void;
  onRemove(): void;
  onCatalog(skill: SkillSelection): void;
  onInstall(): void;
}) {
  const [skills, setSkills] = useState<SkillRef[]>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void request<{ skills: { ref: SkillRef }[] }>("repository", { source: repository.source }, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setSkills(value.skills.map(({ ref }) => ref)); },
        (failure) => { if (!controller.signal.aborted) setError(messageFor(failure)); });
    return () => controller.abort();
  }, [repository.source, retry]);

  return <section className="section saved-screen" aria-labelledby="saved-heading">
    <BackButton disabled={busy} onClick={onBack}>Back to Saved</BackButton>
    <SavedHeading title={repository.sourceId} description="Live repository bookmark">
      <Button size="lg" disabled={busy} data-saved-control="install-repository" onClick={onInstall}>Preview install</Button>
    </SavedHeading>
    {feedback}
    <Notice title="Available skills" detail="Repository contents are refreshed when you open an install preview." />
    {error ? <div className="stack">
      <Notice error title="Repository skills unavailable" detail={error} />
      <Button variant="outline" className="justify-self-start" onClick={() => { setError(""); setRetry((value) => value + 1); }}>Retry</Button>
    </div> : skills ? (skills.length ? <ul className="rows saved-entries" aria-label="Repository skills">
      {skills.map((skill) => <li className="skill-row saved-entry" key={entryKey({ kind: "skill", skill })}>
        <strong className="row-primary">{skill.name}</strong>
        <Button variant="outline" onClick={() => onCatalog({ ref: skill })}>Review skill</Button>
      </li>)}
    </ul> : <EmptyState title="No installable skills found" />) : <div aria-busy="true"><LoadingPlaceholder label="Loading repository skills" /></div>}
    <div className="saved-footer">
      <Button variant="outline" size="lg" disabled={busy} onClick={onRemove}>Remove bookmark</Button>
    </div>
  </section>;
}

function scopeLabel(scope: Scope, folders: FolderInfo[]) {
  if (scope.kind === "global") return "Global · this machine";
  return `Workspace · ${folders.find(({ uri }) => uri === scope.folderUri)?.name ?? "Unavailable"}`;
}

function BatchInstall({ id, entries, title, folder, folders, trusted, onClose, onInstalled }: BatchSource & {
  folder?: FolderInfo;
  folders: FolderInfo[];
  trusted: boolean;
  onClose(): void;
  onInstalled(): void;
}) {
  const defaultFolder = folder ?? folders[0];
  const [destination, setDestination] = useState(trusted ? defaultFolder?.uri ?? "global" : "global");
  const [workspace, setWorkspace] = useState(defaultFolder?.uri ?? "");
  const [preview, setPreview] = useState<CollectionPreview>();
  const [previewError, setPreviewError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string[]>();
  const [skippedSources, setSkippedSources] = useState<string[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [accepted, setAccepted] = useState(false);
  const [review, setReview] = useState<InstallReview>();
  const [result, setResult] = useState<CollectionResult>();
  const [retry, setRetry] = useState<{ itemId: string; review: InstallReview }>();
  const [retryAccepted, setRetryAccepted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const operating = useRef(false);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const retryOrigin = useRef<string>(undefined);
  function backToSelection() {
    setError("");
    setReview(undefined);
    requestAnimationFrame(() => reviewTrigger.current?.focus({ preventScroll: true }));
  }
  function backToResult() {
    setError("");
    setRetry(undefined);
    requestAnimationFrame(() => {
      if (retryOrigin.current) document.querySelector<HTMLElement>(
        `[data-retry-item="${CSS.escape(retryOrigin.current)}"]`)?.focus({ preventScroll: true });
    });
  }
  const scope: Scope = destination === "global" ? { kind: "global" } : { kind: "workspace", folderUri: destination };
  const missingFolder = scope.kind === "workspace" && !folders.some(({ uri }) => uri === scope.folderUri);
  const canMutate = scope.kind === "global" || trusted && !missingFolder;

  useEffect(() => {
    if (!canMutate || result) return;
    const scope: Scope = destination === "global" ? { kind: "global" } : { kind: "workspace", folderUri: destination };
    const controller = new AbortController();
    void request<CollectionPreview>("previewCollection", { id, entries, scope }, controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        const collisions = new Set(next.collisions.flatMap((group) => group.itemIds));
        setSelected((old) => next.items.filter((item) => old ? old.includes(item.id) : !collisions.has(item.id)).map((item) => item.id));
        setPreview(next);
        setPreviewError("");
      },
      (failure) => { if (!controller.signal.aborted) setPreviewError(messageFor(failure)); },
    );
    return () => controller.abort();
  }, [canMutate, destination, entries, id, refresh, result]);

  function resetPreview(nextDestination = destination) {
    if (nextDestination !== destination) setAgents([]);
    setDestination(nextDestination);
    setAccepted(false);
    setPreview(undefined);
    setPreviewError("");
    setReview(undefined);
    setError("");
    setRefresh((value) => value + 1);
  }

  function chooseDestination(value: string) {
    if (value !== "global") setWorkspace(value);
    if (value !== destination) resetPreview(value);
  }

  async function perform(action: () => Promise<void>) {
    if (operating.current) return;
    operating.current = true;
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      setError(messageFor(failure));
    } finally {
      operating.current = false;
      setBusy(false);
    }
  }

  function showReview() {
    if (!preview || !selected || !canMutate) return;
    void perform(async () => {
      setReview(await request<InstallReview>("reviewCollection", {
        id: preview.id, itemIds: selected, agentIds: agents, acceptReplacements: accepted,
      }));
    });
  }

  function install() {
    if (!review || !canMutate) return;
    void perform(async () => {
      try {
        setResult(await request<CollectionResult>("installCollection", { id: review.id }));
        onInstalled();
      } catch (failure) {
        setReview(undefined);
        throw failure;
      }
    });
  }

  function reviewRetry(itemId: string) {
    retryOrigin.current = itemId;
    if (!result || !canMutate) return;
    void perform(async () => {
      const next = await request<InstallReview>("reviewRetry", { id: result.id, itemId });
      setRetryAccepted(false);
      setRetry({ review: next, itemId });
    });
  }

  function retryInstall() {
    if (!result || !retry || !canMutate) return;
    void perform(async () => {
      try {
        setResult(await request<CollectionResult>("retryItem", {
          id: result.id, itemId: retry.itemId, reviewId: retry.review.id, acceptReplacements: retryAccepted,
        }));
        onInstalled();
      } finally {
        setRetry(undefined);
      }
    });
  }

  const feedback = error && <Notice error title="Collection installation needs attention" detail={error} />;
  const unavailable = !canMutate && <Notice title="Workspace is unavailable or restricted" detail={result
    ? "Open and trust the original workspace to retry this installation."
    : "Choose Global or trust the selected folder."} />;
  if (result && retry) return <InstallDialog busy={busy} size="wide" onClose={onClose}><section className="section saved-screen">
    <BackButton disabled={busy} onClick={backToResult}>Back to result</BackButton>
    <SavedHeading dialog title="Retry failed skill" description={`${scopeLabel(retry.review.scope, folders)} · ${retry.review.targets.map((agent) => agent.displayName).join(", ")}`} />
    <div className="saved-form saved-confirmation">
      {feedback}
      {unavailable}
      {retry.review.skills.map((skill) => <div className="saved-choice" key={skill.name}>
        <strong>{skill.name}</strong><small>{skill.sourceId}</small>
      </div>)}
      {result.succeeded.length > 0 && <p className="quiet">The earlier successful installations are already in this destination.</p>}
      {retry.review.conflicts.length > 0 && <div className="stack">
        {retry.review.conflicts.map(({ skill, installedSource }) => <Notice key={skill.name} title={skill.name}
          detail={`Existing copy · ${installedSource ?? "untracked or unknown source"}`} />)}
        <label className="selection"><input type="checkbox" checked={retryAccepted} disabled={busy}
          onChange={(event) => setRetryAccepted(event.target.checked)} />Replace the existing copy</label>
      </div>}
      <div className="saved-footer">
        <Button variant="outline" size="lg" disabled={busy} onClick={backToResult}>Cancel</Button>
        <Button size="lg" disabled={busy || !canMutate || !!retry.review.conflicts.length && !retryAccepted}
          onClick={retryInstall}>{busy ? "Retrying…" : "Retry install"}</Button>
      </div>
    </div>
  </section></InstallDialog>;

  if (result) {
    const failed = result.failed.length;
    const resultTitle = failed ? "Some skills could not be installed" : result.succeeded.length ? "Collection installed" : "Skills already installed";
    const summary = [`${result.succeeded.length} installed`, result.skipped.length ? `${result.skipped.length} skipped` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(" · ");
    const targets = review?.targets.map((agent) => agent.displayName).join(", ") || result.agentIds.join(", ");
    return <InstallDialog busy={busy} size="wide" onClose={onClose}><section className="section saved-screen">
      <SavedHeading dialog title={resultTitle}
        description={`${scopeLabel(result.scope, folders)}${targets ? ` · ${targets}` : ""}`} />
      {feedback}
      {unavailable}
      <Notice title={summary} detail={failed ? "Retry failed skills from the original destination." : undefined} />
      <ul className="rows saved-entries operation-outcome" aria-label="Installation results">
        {[...result.succeeded, ...result.skipped, ...result.failed].map((item) => {
          const status = item.outcome.status;
          const label = status === "tracking-failed" ? "Files installed · tracking missing"
            : status.charAt(0).toUpperCase() + status.slice(1);
          return <li className="skill-row saved-entry" key={item.id}>
            <span className="row-primary"><strong>{item.skill.name}</strong><small>{item.skill.sourceId}</small></span>
            <span className="saved-result-status" data-failed={status === "failed" || status === "tracking-failed"}>
              {label}{item.outcome.reason && <small>{item.outcome.reason}</small>}
            </span>
            {failed > 1 && (status === "failed" || status === "tracking-failed") && <Button variant="outline"
              disabled={busy || !canMutate} data-retry-item={item.id} onClick={() => reviewRetry(item.id)}>Retry {item.skill.name}</Button>}
          </li>;
        })}
      </ul>
      <div className="saved-footer">
        {failed === 1 && <Button size="lg" disabled={busy || !canMutate}
          data-retry-item={result.failed[0]!.id} onClick={() => reviewRetry(result.failed[0]!.id)}>Retry failed skill</Button>}
        <Button size="lg" disabled={busy} onClick={onClose}>Done</Button>
      </div>
    </section></InstallDialog>;
  }

  const itemIds = selected ?? [];
  const collisions = new Set(preview?.collisions.flatMap((group) => group.itemIds));
  const conflicts = preview?.items.filter((item) => itemIds.includes(item.id) && item.conflict) ?? [];
  const sourcePending = preview?.collisions.some((group) => !skippedSources.includes(group.name)
    && !group.itemIds.some((itemId) => itemIds.includes(itemId)));
  const workspaceDestination = folders.find(({ uri }) => uri === workspace) ?? defaultFolder;
  return <InstallDialog busy={busy} size="wide" onClose={onClose}><section className="section saved-screen">
    {review && <BackButton disabled={busy} onClick={backToSelection}>Back to selection</BackButton>}
    <SavedHeading dialog title={id ? "Install collection" : `Install ${title}`}
      description="Review the resolved skills and choose where to install them." />
    {feedback}
    <div className="saved-preview">
      <div className="saved-choice-group" aria-busy={canMutate && !preview && !previewError}>
        {canMutate && !preview && !previewError && <LoadingPlaceholder label="Resolving saved sources" /> }
        {previewError && <Notice error title="Collection preview unavailable" detail={previewError} />}
        {preview && <>
          <h3>{sourcePending ? "Source needs a choice" : `${itemIds.length} selected`}</h3>
          {!preview.items.length && <EmptyState title="No installable skills found" />}
          {preview.unresolved.map(({ entry, reason }, i) => <Notice key={i} title={entryName(entry)} detail={reason} />)}
          {preview.collisions.map((group) => <fieldset className="saved-choice-group" key={group.name} disabled={busy || !!review}>
            <legend>Choose a source for {group.name}</legend>
            <Notice title={`Multiple sources contain ${group.name}`} detail="Choose which source to use if you want to install this skill." />
            {preview.items.filter((item) => group.itemIds.includes(item.id)).map((item) => <label className="saved-choice" key={item.id}>
              <input name={group.name} type="radio" checked={itemIds.includes(item.id)} onChange={() => {
                setSelected((old) => [...(old ?? []).filter((key) => !group.itemIds.includes(key)), item.id]);
                setSkippedSources((old) => old.filter((name) => name !== group.name));
                setAccepted(false);
              }} />
              <span>{item.skill.sourceId}</span><small>{item.skill.name}</small>
            </label>)}
            {!skippedSources.includes(group.name) && <Button variant="ghost" className="justify-self-start" disabled={busy || !!review}
              onClick={() => {
                setSelected((old) => (old ?? []).filter((itemId) => !group.itemIds.includes(itemId)));
                setSkippedSources((old) => [...old, group.name]);
                setAccepted(false);
              }}>Skip {group.name}</Button>}
          </fieldset>)}
          {preview.items.filter((item) => !collisions.has(item.id)).map((item) => <label className="saved-choice" key={item.id}>
            <input type="checkbox" checked={itemIds.includes(item.id)} disabled={busy || !!review} onChange={(event) => {
              const checked = event.currentTarget.checked;
              setSelected((old) => checked ? [...(old ?? []), item.id] : (old ?? []).filter((same) => same !== item.id));
              setAccepted(false);
            }} />
            <span>{item.skill.name}</span><small>{item.skill.sourceId}</small>
          </label>)}
          {conflicts.length > 0 && <div className="stack">
            {conflicts.map((item) => <Notice key={item.id} title={item.skill.name}
              detail={`Existing copy · ${item.conflict?.installedSource ?? "untracked or unknown source"}`} />)}
            <label className="selection"><input type="checkbox" checked={accepted} disabled={busy || !!review}
              onChange={(event) => setAccepted(event.target.checked)} />Replace conflicting installations in this destination</label>
          </div>}
        </>}
        {(previewError || error || !!preview?.unresolved.length) && <Button variant="outline" className="justify-self-start"
          disabled={busy || !canMutate} onClick={() => resetPreview()}>Refresh preview</Button>}
      </div>
      <article className="detail saved-summary">
        <h3>Destination</h3>
        <ToggleGroup aria-label="Destination" value={[scope.kind]} className="controls" disabled={busy}
          onValueChange={([value]) => {
            if (value === "global") chooseDestination("global");
            if (value === "workspace" && workspaceDestination) chooseDestination(workspaceDestination.uri);
          }}>
          <Toggle value="workspace" disabled={!workspaceDestination} render={<Button size="sm" variant="outline" />}>Workspace</Toggle>
          <Toggle value="global" render={<Button size="sm" variant="outline" />}>Global</Toggle>
        </ToggleGroup>
        {scope.kind === "global" ? <p className="quiet">All projects on this machine</p> : folders.length > 1 || missingFolder && folders.length > 0 ? (
          <label className="field"><span className="sr-only">Workspace folder</span>
            <select value={destination} disabled={busy} onChange={(event) => chooseDestination(event.target.value)}>
              {missingFolder && <option value={destination}>Folder unavailable</option>}
              {folders.map((item) => <option key={item.uri} value={item.uri}>{item.displayPath}</option>)}
            </select>
          </label>
        ) : <p className="quiet">{folders.find(({ uri }) => uri === destination)?.name ?? "Folder unavailable"}</p>}
        {unavailable}
        {canMutate && <AgentPicker key={destination} scope={scope} agents={agents} onChange={setAgents} disabled={busy || !!review} />}
        {preview && <p className="quiet">
          {itemIds.length} {itemIds.length === 1 ? "skill selected" : "skills selected"} for {title}.
        </p>}
      </article>
    </div>
    <footer className="install-actions">
      <Button className="install-cancel" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      {review ? <Button aria-busy={busy} disabled={busy || !canMutate} onClick={install}>
        {busy ? "Installing…" : `Install ${review.skills.length} ${review.skills.length === 1 ? "skill" : "skills"}`}
      </Button> : <Button ref={reviewTrigger} aria-busy={busy} disabled={busy || !preview || !itemIds.length || !agents.length || !canMutate || sourcePending || conflicts.length > 0 && !accepted}
        onClick={showReview}>{busy ? "Reviewing…" : "Review selection"}</Button>}
    </footer>
  </section></InstallDialog>;
}
