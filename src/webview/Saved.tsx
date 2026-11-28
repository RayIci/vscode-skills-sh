import { useEffect, useState } from "react";
import type { CollectionPreview, CollectionResult } from "../host/collections";
import type { InstallReview } from "../host/operations";
import type { SavedAction, SavedEntry, SavedState } from "../host/saved";
import type { Scope } from "../shared/contracts";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { EmptyState, messageFor, Notice } from "./feedback";
import { AgentPicker, DestinationField, OutcomeList } from "./InstallReview";
import type { SkillSelection } from "./skill-types";

interface Props {
  active: boolean;
  folder?: FolderInfo;
  trusted: boolean;
  onCatalog(skill: SkillSelection): void;
  onInstalled(): void;
}

export function Saved({ active, folder, trusted, onCatalog, onInstalled }: Props) {
  const [data, setData] = useState<SavedState>();
  const [collectionId, setCollectionId] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"create" | "rename" | "delete">();
  const [error, setError] = useState("");
  const [batch, setBatch] = useState<{ title: string; id?: string; entries?: SavedEntry[] }>();
  const [busy, setBusy] = useState(false);
  const collection = data?.collections.find((item) => item.id === collectionId);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void request<SavedState>("readSaved", undefined, controller.signal).then(setData, (failure) => {
      if (!controller.signal.aborted) setError(messageFor(failure));
    });
    return () => controller.abort();
  }, [active]);

  async function save(action: SavedAction) {
    setError("");
    setBusy(true);
    try {
      setData(await request<SavedState>("save", action));
      setMode(undefined);
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  function addEntry(entry: SavedEntry) {
    if (!collection) return;
    void save({ type: "collection.entry.add", id: collection.id, entry });
  }

  if (batch) return <BatchInstall key={batch.id ?? batch.title} {...batch} folder={folder} trusted={trusted}
    onBack={() => setBatch(undefined)} onInstalled={onInstalled} />;

  return <section className="section" aria-labelledby="saved-heading">
    <div className="section-header">
      <div><h2 id="saved-heading">{collection?.name ?? "Saved"}</h2>
        <p className="quiet">{collection ? "Collection" : "Favorites, repository bookmarks, and collections."}</p></div>
      {collection ? (
        <div className="controls">
          <Button variant="ghost" onClick={() => { setCollectionId(""); setMode(undefined); }}>Back to Saved</Button>
          <Button variant="outline" onClick={() => { setName(collection.name); setMode("rename"); }}>Rename</Button>
          <Button onClick={() => setBatch({ id: collection.id, title: collection.name })} disabled={!collection.entries.length}>Install all</Button>
        </div>
      ) : <Button variant="outline" onClick={() => { setMode("create"); setName(""); }}>New collection</Button>}
    </div>
    {error && <Notice error title="Saved items need attention" detail={error} />}
    {(mode === "create" || (mode === "rename" && collection)) && (
      <form className="inline-form" onSubmit={(event) => {
        event.preventDefault();
        if (mode === "rename" && collection) void save({ type: "collection.rename", id: collection.id, name });
        if (mode === "create") void save({ type: "collection.create", name });
      }}>
        <label className="field">Collection name<Input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} /></label>
        <Button type="submit" disabled={busy || !name.trim()}>{mode === "create" ? "Create collection" : "Save name"}</Button>
        <Button variant="ghost" type="button" disabled={busy} onClick={() => setMode(undefined)}>Cancel</Button>
      </form>
    )}
    {!data && !error && <p className="quiet" role="status">Loading saved skills…</p>}
    {collection && <>
      {!collection.entries.length && <EmptyState title="This collection is empty" detail="Add a favorite or bookmarked repository below." />}
      {!!collection.entries.length && <ul className="rows" aria-label="Collection entries">
        {collection.entries.map((entry, i) => <li className="skill-row" key={entryName(entry) + i}>
          <span className="row-primary"><strong>{entryName(entry)}</strong><small>{entry.kind === "skill" ? entry.skill.sourceId : "Live repository"}</small></span>
          <Button variant="outline" size="sm" onClick={() => setBatch({ title: entryName(entry), entries: [entry] })}>Install</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void save({ type: "collection.entry.remove", id: collection.id, entry })}>Remove entry</Button>
        </li>)}
      </ul>}
      <div className="stack">
        <h3>Add to collection</h3>
        <label className="field"><span className="sr-only">Pick a bookmark or favorite</span>
          <select value="" disabled={busy} onChange={(event) => {
            const [kind, raw] = event.target.value.split(":");
            const index = Number(raw);
            const skill = data?.favorites[index];
            const repository = data?.repositories[index];
            if (kind === "skill" && skill) addEntry({ kind, skill });
            if (kind === "repository" && repository) addEntry({ kind, repository });
          }}>
            <option value="">Choose a favorite or repository</option>
            {data?.favorites.map((skill, i) => <option key={"skill" + i} value={`skill:${i}`}>{skill.name} · {skill.sourceId}</option>)}
            {data?.repositories.map((repo, i) => <option key={"repository" + i} value={`repository:${i}`}>{repo.sourceId} · Repository</option>)}
          </select>
        </label>
      </div>
      {mode === "delete" ? <div className="controls">
        <strong>Delete {collection.name}?</strong>
        <Button variant="destructive" disabled={busy} onClick={() => void save({ type: "collection.delete", id: collection.id })}>Confirm deletion</Button>
        <Button variant="ghost" onClick={() => setMode(undefined)}>Cancel</Button>
      </div> : <Button variant="outline" className="justify-self-start" onClick={() => setMode("delete")}>Delete collection</Button>}
    </>}
    {data && !collection && <div className="split">
      <div className="stack">
        <h3>Favorites</h3>
        {!data.favorites.length && <p className="quiet">No favorite skills yet.</p>}
        <ul className="rows">
          {data.favorites.map((skill) => <li className="skill-row" key={JSON.stringify([skill.sourceId, skill.name, skill.ref])}>
            <button type="button" className="row-primary text-left" onClick={() => onCatalog({ ref: skill })}>
              <strong>{skill.name}</strong><small>{skill.sourceId}</small>
            </button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void save({ type: "favorite.remove", skill })}>Unfavorite</Button>
          </li>)}
        </ul>
      </div>
      <div className="stack">
        <h3>Repositories</h3>
        {!data.repositories.length && <p className="quiet">No repository bookmarks yet.</p>}
        <ul className="rows">
          {data.repositories.map((repository) => <li className="skill-row" key={repository.sourceId}>
            <span className="row-primary"><strong>{repository.sourceId}</strong><small>Live repository bookmark</small></span>
            <Button variant="outline" size="sm" onClick={() => setBatch({ title: repository.sourceId, entries: [{ kind: "repository", repository }] })}>Preview</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void save({ type: "repository.remove", repository })}>Remove</Button>
          </li>)}
        </ul>
        <h3 className="mt-3">Collections</h3>
        {!data.collections.length && <p className="quiet">No collections yet.</p>}
        <ul className="rows">
          {data.collections.map((item) => <li key={item.id}>
            <button className="skill-row" type="button" onClick={() => { setCollectionId(item.id); setMode(undefined); }}>
              <span className="row-primary"><strong>{item.name}</strong><small>{item.entries.length} {item.entries.length === 1 ? "entry" : "entries"}</small></span>
            </button>
          </li>)}
        </ul>
      </div>
    </div>}
  </section>;
}

function entryName(entry: SavedEntry) {
  return entry.kind === "skill" ? entry.skill.name : entry.repository.sourceId;
}

function BatchInstall({ id, entries, title, folder, trusted, onBack, onInstalled }: {
  id?: string;
  entries?: SavedEntry[];
  title: string;
  folder?: FolderInfo;
  trusted: boolean;
  onBack(): void;
  onInstalled(): void;
}) {
  const [destination, setDestination] = useState(folder?.uri ?? "global");
  const [preview, setPreview] = useState<CollectionPreview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [accepted, setAccepted] = useState(false);
  const [review, setReview] = useState<InstallReview>();
  const [result, setResult] = useState<CollectionResult>();
  const [retry, setRetry] = useState<{ itemId: string; review: InstallReview }>();
  const [retryAccepted, setRetryAccepted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scope: Scope = destination === "global" ? { kind: "global" } : { kind: "workspace", folderUri: destination };
  const missingFolder = scope.kind === "workspace" && folder?.uri !== scope.folderUri;
  const canMutate = scope.kind === "global" || trusted && !missingFolder;

  async function showPreview() {
    setError("");
    setBusy(true);
    try {
      const next = await request<CollectionPreview>("previewCollection", { id, entries, scope });
      const collisions = new Set(next.collisions.flatMap((group) => group.itemIds));
      setSelected(next.items.filter((item) => !collisions.has(item.id)).map((item) => item.id));
      setPreview(next);
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  async function showReview() {
    if (!preview) return;
    setError("");
    setBusy(true);
    try {
      setReview(await request<InstallReview>("reviewCollection", {
        id: preview.id, itemIds: selected, agentIds: agents, acceptReplacements: accepted,
      }));
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  async function install() {
    if (!review) return;
    setError("");
    setBusy(true);
    try {
      setResult(await request<CollectionResult>("installCollection", { id: review.id }));
      onInstalled();
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  async function reviewRetry(itemId: string) {
    if (!result) return;
    setError("");
    setBusy(true);
    try {
      const next = await request<InstallReview>("reviewRetry", { id: result.id, itemId });
      setRetryAccepted(false);
      setRetry({ review: next, itemId });
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  async function retryInstall() {
    if (!result || !retry) return;
    setError("");
    setBusy(true);
    try {
      setResult(await request<CollectionResult>("retryItem", { id: result.id, itemId: retry.itemId, reviewId: retry.review.id, acceptReplacements: retryAccepted }));
      setRetry(undefined);
      onInstalled();
    } catch (failure) { setError(messageFor(failure)); }
    finally { setBusy(false); }
  }

  const hasConflicts = !!preview?.items.some((item) => selected.includes(item.id) && item.conflict);
  const collisions = new Set(preview?.collisions.flatMap((group) => group.itemIds));
  return <section className="section">
    <div className="section-header"><div><h2>Install {title}</h2>
      <p className="quiet">{scope.kind === "global" ? "Global · this machine" : `Workspace · ${folder?.name ?? "Unavailable"}`}</p></div>
      <Button variant="ghost" disabled={busy} onClick={onBack}>Back to Saved</Button>
    </div>
    {error && <Notice error title="Collection installation needs attention" detail={error} />}
    {result ? <>
      <Notice title={`${result.succeeded.length} installed · ${result.skipped.length} skipped · ${result.failed.length} failed`} />
      <OutcomeList outcomes={[...result.succeeded, ...result.skipped, ...result.failed].map((item) => item.outcome)} />
      {result.failed.map((item) => <Button variant="outline" key={item.id} className="justify-self-start" disabled={busy}
        onClick={() => void reviewRetry(item.id)}>Retry {item.skill.name}</Button>)}
      {retry && <article className="detail">
        <h3>Review retry</h3>
        <p>{retry.review.skills.map((skill) => skill.name).join(", ")}</p>
        <p className="quiet">{retry.review.targets.map((target) => target.displayName).join(", ")} · {scope.kind}</p>
        {retry.review.conflicts.length > 0 && <>
          {retry.review.conflicts.map(({ skill, installedSource }) => <Notice key={skill.name} title={skill.name}
            detail={`Existing copy · ${installedSource ?? "untracked or unknown source"}`} />)}
          <label className="selection"><input type="checkbox" checked={retryAccepted}
            onChange={(event) => setRetryAccepted(event.target.checked)} />Replace the existing copy</label>
        </>}
        <div className="controls"><Button variant="ghost" onClick={() => setRetry(undefined)}>Cancel</Button>
          <Button disabled={busy || !!retry.review.conflicts.length && !retryAccepted} onClick={() => void retryInstall()}>Retry install</Button></div>
      </article>}
    </> : !preview ? <div className="stack max-w-lg">
      <DestinationField value={destination} folders={folder ? [folder] : []} onChange={setDestination} disabled={busy} />
      {!canMutate && <Notice title="Workspace is unavailable or restricted" detail="Choose Global or trust the selected folder." />}
      <Button className="justify-self-start" disabled={busy || !canMutate} onClick={() => void showPreview()}>{busy ? "Resolving sources…" : "Preview install"}</Button>
    </div> : <div className="split">
      <div className="stack">
        <h3>Skills to install</h3>
        {preview.unresolved.map(({ entry, reason }, i) => <Notice key={i} title={entryName(entry)} detail={reason} />)}
        {preview.collisions.map((group) => <fieldset className="detail" key={group.name} disabled={busy || !!review}>
          <legend>Choose a source for {group.name}</legend>
          {preview.items.filter((item) => group.itemIds.includes(item.id)).map((item) => <label className="selection" key={item.id}>
            <input name={group.name} type="radio" checked={selected.includes(item.id)} onChange={() => {
              setSelected((old) => [...old.filter((key) => !group.itemIds.includes(key)), item.id]);
            }} />{item.skill.sourceId}
          </label>)}
        </fieldset>)}
        {preview.items.filter((item) => !collisions.has(item.id)).map((item) => <label className="selection detail" key={item.id}>
          <input type="checkbox" checked={selected.includes(item.id)} disabled={busy || !!review}
            onChange={(event) => setSelected((old) => event.target.checked ? [...old, item.id] : old.filter((same) => same !== item.id))} />
          <span>{item.skill.name}<small className="block">{item.skill.sourceId}</small></span>
        </label>)}
        {hasConflicts && <label className="selection"><input type="checkbox" checked={accepted} disabled={!!review}
          onChange={(event) => setAccepted(event.target.checked)} /> Replace conflicting installations in this destination</label>}
      </div>
      <article className="detail">
        <AgentPicker scope={scope} agents={agents} onChange={setAgents} disabled={busy || !!review} />
        {review ? <div className="controls">
          <Button variant="ghost" onClick={() => setReview(undefined)} disabled={busy}>Back to selection</Button>
          <Button disabled={busy || !canMutate} onClick={() => void install()}>{busy ? "Installing…" : `Install ${review.skills.length} ${review.skills.length === 1 ? "skill" : "skills"}`}</Button>
        </div> : <Button disabled={busy || !selected.length || !agents.length || !canMutate || hasConflicts && !accepted}
          onClick={() => void showReview()}>Review selection</Button>}
      </article>
    </div>}
  </section>;
}
