import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { ArrowLeft, FileText, Folder, Plus, ShieldCheck, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PublicMetadata } from "../host/catalog";
import type { PreviewFile, PreviewFileContent, SkillPreview } from "../host/preview";
import type { SavedAction, SavedState } from "../host/saved";
import { request } from "./bridge";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { countLabel, GitHubStarCount, GitHubStars, messageFor, Notice } from "./feedback";
import { skillKey, type SkillSelection } from "./skill-types";

export type SkillView = "summary" | "files" | "audit" | "collection";

interface Props {
  skill: SkillSelection;
  stars?: number | null;
  view: SkillView;
  savedState?: SavedState;
  savedError: string;
  openButton: RefObject<HTMLButtonElement | null>;
  onOpen(): void;
  onSaved(state: SavedState): void;
  onRetrySaved(): void;
  onView(view: SkillView): void;
  onBack(): void;
  onInstall(): void;
}

const providerNames: Record<string, string> = { ath: "Gen Agent Trust Hub", socket: "Socket", snyk: "Snyk" };

export function SkillReview({ skill, stars, view, savedState, savedError, openButton, onOpen,
  onSaved, onRetrySaved, onView, onBack, onInstall }: Props) {
  const [metadata, setMetadata] = useState<PublicMetadata>();
  const [preview, setPreview] = useState<SkillPreview>();
  const [previewError, setPreviewError] = useState("");
  const [fileError, setFileError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [retry, setRetry] = useState(0);
  const [document, setDocument] = useState<{ name: string; content: PreviewFileContent }>();
  const [filePath, setFilePath] = useState("SKILL.md");
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState("");
  const [saveError, setSaveError] = useState("");
  const reading = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const fileHeading = useRef<HTMLHeadingElement>(null);
  const documentPreview = useRef<HTMLPreElement>(null);
  const key = skillKey(skill.ref);
  const favorite = savedState?.favorites.some((entry) => skillKey(entry) === key) ?? false;

  useEffect(() => {
    const controller = new AbortController();
    void request<PublicMetadata>("metadata", { skill: skill.ref, catalogId: skill.catalog?.id }, controller.signal)
      .then(setMetadata, () => {});
    return () => controller.abort();
  }, [skill]);

  useEffect(() => {
    if (!preview) return;
    return () => {
      reading.current?.abort();
      void request("closePreview", { id: preview.id }).catch(() => {});
    };
  }, [preview]);

  useEffect(() => {
    if (view !== "summary") heading.current?.focus();
  }, [view]);

  const needsFiles = !skill.summary || view === "files";
  useEffect(() => {
    if (!needsFiles || preview) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setPreviewError("");
    void request<SkillPreview>("preview", { skill: skill.ref }, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setLoading(false);
      setPreview(result);
      setDocument({ name: "SKILL.md", content: result.document });
    }, (error) => {
      if (controller.signal.aborted) return;
      setLoading(false);
      setPreviewError(messageFor(error));
    });
    return () => controller.abort();
  }, [skill, needsFiles, preview, retry]);

  function refreshFiles() {
    reading.current?.abort();
    setFileError("");
    setFilePath("SKILL.md");
    setLoadingFile(false);
    setDocument(undefined);
    setPreview(undefined);
    setRetry((value) => value + 1);
  }

  async function chooseFile(path: string) {
    if (!preview) return;
    reading.current?.abort();
    setFilePath(path);
    setFileError("");
    if (path === "SKILL.md") {
      setDocument({ name: path, content: preview.document });
      setLoadingFile(false);
      return;
    }
    const controller = new AbortController();
    reading.current = controller;
    setLoadingFile(true);
    try {
      const content = await request<PreviewFileContent>("previewFile", { id: preview.id, path }, controller.signal);
      if (!controller.signal.aborted) setDocument({ name: path, content });
    } catch (error) {
      if (!controller.signal.aborted) setFileError(messageFor(error));
    } finally {
      if (!controller.signal.aborted) setLoadingFile(false);
    }
  }

  async function save(action: SavedAction, confirmation = "") {
    if (saving) return false;
    setSaving(true);
    setSaveResult("");
    setSaveError("");
    try {
      onSaved(await request<SavedState>("save", action));
      setSaveResult(confirmation);
      return true;
    } catch (error) {
      setSaveError(messageFor(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function openExternal(url: string) {
    setSaveError("");
    void request("openExternal", { url }).catch((error) => setSaveError(messageFor(error)));
  }

  const title = skill.title ?? skill.ref.name;
  const summary = preview?.summary ?? skill.summary ?? (loading ? "Loading the skill summary…" : "Summary unavailable. Review SKILL.md for skill instructions.");
  const repositoryUrl = skill.repositoryUrl ?? (/^https?:\/\//u.test(skill.ref.source)
    ? skill.ref.source.split("#")[0]?.replace(/\.git$/u, "") : undefined);
  const installCount = skill.catalog?.installs;
  const starCount = metadata?.stars ?? (stars !== undefined ? stars : metadata?.stars);

  const favoriteButton = <Button variant="outline" size="lg" disabled={saving || !savedState}
    aria-label={favorite ? "Remove from favorites" : "Save skill"} aria-pressed={favorite}
    onClick={() => void save({ type: favorite ? "favorite.remove" : "favorite.add", skill: skill.ref })}>
    <Star data-icon="inline-start" fill={favorite ? "currentColor" : "none"}
      className={favorite ? "favorite-mark" : undefined} />
    {favorite ? "Saved" : "Save skill"}
  </Button>;

  const auditLink = metadata?.catalogUrl && <Button variant="outline" size="lg" onClick={() => openExternal(metadata.catalogUrl!)}>
    Open on Skills.sh
  </Button>;

  const actionError = saveError && <Notice error title="Could not complete the action" detail={saveError} />;
  const feedback = actionError || (saveResult && <span className="quiet" role="status">{saveResult}</span>);

  if (view === "summary") {
    return <article className="detail discover-summary" aria-label={`About ${title}`}>
      <div className="skill-heading">
        <h3>{title}</h3>
        <p className="quiet">{skill.ref.sourceId}</p>
      </div>
      <div className="skill-summary-text">
        <h4 className="compact-summary-label">Summary</h4>
        <p>{summary}</p>
      </div>
      <div className="counts summary-metrics" aria-label="Skill metrics">
        <span className="metric">{countLabel(installCount, "installs")}</span>
        <GitHubStarCount value={starCount} />
      </div>
      <footer className="skill-actions summary-actions">
        <Button ref={openButton} size="lg" onClick={onOpen}>Open</Button>
      </footer>
    </article>;
  }

  if (view === "collection" && savedState) {
    return <CollectionPicker skill={skill} state={savedState} heading={heading} busy={saving} error={saveError}
      onCancel={() => { setSaveError(""); onView("files"); }}
      onSave={async (action, collection) => {
        if (await save(action, `Added to ${collection}.`)) onView("files");
      }} />;
  }

  if (view === "audit") {
    return <article className="section standalone-skill">
      <Button variant="ghost" className="justify-self-start" onClick={() => onView("files")}><ArrowLeft data-icon="inline-start" />Back to files</Button>
      <div className="skill-heading">
        <h2 ref={heading} tabIndex={-1}>Security audit</h2>
        <p className="quiet">{title} · {skill.ref.sourceId}</p>
      </div>
      {metadata?.audits?.length ? <ul className="rows audit-rows" aria-label="Published audit results">
        {metadata.audits.map((audit) => <li className="skill-row" key={audit.provider}>
          <span className="row-primary"><strong>{providerNames[audit.provider] ?? audit.provider}</strong>
            {audit.analyzedAt && <small>{audit.analyzedAt.slice(0, 10)}</small>}
          </span>
          <span className="quiet">{audit.risk}</span>
          {audit.url && <Button variant="outline" size="sm" onClick={() => openExternal(audit.url!)}>Open report</Button>}
        </li>)}
      </ul> : <Notice title="Published audit results are unavailable" detail="Try the skill’s listing on Skills.sh if a listing is available." />}
      <div className="controls">{auditLink}</div>
      {actionError}
    </article>;
  }

  return <article className="section standalone-skill">
    <Button variant="ghost" className="justify-self-start" onClick={onBack}><ArrowLeft data-icon="inline-start" />Back to results</Button>
    <div className="review-heading">
      <div className="skill-heading">
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
        <p className="quiet">{skill.ref.sourceId}</p>
      </div>
      <dl className="review-metrics">
        <div><dd>{installCount == null ? "—" : compact(installCount)}</dd><dt>Skills.sh installs</dt></div>
        <div><dd>{starCount == null ? "—" : compact(starCount)}</dd><dt><GitHubStars label="GitHub repository stars" /></dt></div>
      </dl>
    </div>
    <div className="review-summary"><h3>Summary</h3><p>{summary}</p></div>
    <div className="skill-actions review-actions">
      <div className="controls">
        <Button variant="outline" size="lg" disabled={!preview} onClick={() => {
          void chooseFile("SKILL.md");
          documentPreview.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
          fileHeading.current?.focus({ preventScroll: true });
          fileHeading.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
        }}><FileText data-icon="inline-start" />Review SKILL.md</Button>
        <Button variant="outline" size="lg" onClick={() => onView("audit")}>
          <ShieldCheck data-icon="inline-start" />View audit
        </Button>
        {favoriteButton}
        <Button variant="outline" size="lg" disabled={saving || !savedState} onClick={() => {
          setSaveError("");
          setSaveResult("");
          onView("collection");
        }}><Plus data-icon="inline-start" />Add to collection</Button>
      </div>
      <Button size="lg" onClick={onInstall}>Install skill</Button>
    </div>
    {savedError && <div className="controls">
      <Notice error title="Could not load your saved skills and collections" detail={savedError} />
      <Button variant="outline" onClick={onRetrySaved}>Reload saved items</Button>
    </div>}
    {feedback}
    {(previewError || fileError) && <div className="controls">
      <Notice error title="File preview unavailable" detail={fileError || previewError} />
      <Button variant="outline" onClick={refreshFiles}>Reload skill files</Button>
    </div>}
    <div className="skill-file-grid">
      <section className="detail review-panel">
        <h3>Skill files</h3>
        {loading && <p className="quiet" role="status">Loading skill files…</p>}
        {preview && <FileTree files={preview.files} selected={filePath} onSelect={(path) => void chooseFile(path)} />}
      </section>
      <section className="detail review-panel review-document">
        <h3 ref={fileHeading} tabIndex={-1}>{filePath}</h3>
        {preview && <p className="quiet review-revision" title={preview.skillPath}>{preview.skillPath} · {preview.revision.slice(0, 10)}</p>}
        {loadingFile ? <p className="quiet" role="status">Loading {filePath}…</p> :
          document?.name === filePath && (document.content.kind === "text"
            ? <pre ref={documentPreview} className="skill-document">{document.content.text}</pre>
            : <p className="quiet">This file cannot be previewed ({document.content.kind}).</p>)}
      </section>
      <section className="detail review-panel">
        <h3>Security audit</h3>
        <strong>Provider reports</strong>
        <p className="quiet">Review the findings published by Skills.sh and its audit partners.</p>
        {repositoryUrl && <Button variant="outline" size="lg" className="justify-self-start" onClick={() => openExternal(repositoryUrl)}>
          Open repository
        </Button>}
      </section>
    </div>
  </article>;
}

function compact(value: number) {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function CollectionPicker({ skill, state, heading, busy, error, onCancel, onSave }: {
  skill: SkillSelection;
  state: SavedState;
  heading: RefObject<HTMLHeadingElement | null>;
  busy: boolean;
  error: string;
  onCancel(): void;
  onSave(action: SavedAction, collection: string): Promise<void>;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const key = skillKey(skill.ref);
  const entries = state.collections.map((collection) => ({
    ...collection,
    included: collection.entries.some((entry) => entry.kind === "skill" && skillKey(entry.skill) === key),
  }));
  const target = entries.find((entry) => entry.id === selected && !entry.included);
  const skillEntry = { kind: "skill", skill: skill.ref } as const;
  const back = creating ? () => setCreating(false) : onCancel;

  return <article className="section standalone-skill">
    <Button variant="ghost" className="justify-self-start" disabled={busy} onClick={back}>
      <ArrowLeft data-icon="inline-start" />{creating ? "Back to collections" : "Back to skill"}
    </Button>
    <div className="skill-heading">
      <h2 ref={heading} tabIndex={-1}>{creating ? "Create collection" : "Add to collection"}</h2>
      <p className="quiet">{skill.title ?? skill.ref.name} · {skill.ref.sourceId}</p>
    </div>
    <form className="skill-collection-form" onSubmit={(event) => {
      event.preventDefault();
      if (busy) return;
      if (creating && name.trim()) {
        void onSave({ type: "collection.create", name: name.trim(), entries: [skillEntry] }, name.trim());
      } else if (!creating && target) {
        void onSave({ type: "collection.entry.add", id: target.id, entry: skillEntry }, target.name);
      }
    }}>
      {error && <Notice error title="Could not add this skill" detail={error} />}
      {creating ? <label className="field">Collection name
        <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} disabled={busy} />
      </label> : entries.length ? <RadioGroup aria-label="Collections" className="skill-collection-choices"
        value={selected} onValueChange={setSelected} disabled={busy}>
        {entries.map((entry) => <label className="skill-collection-option" key={entry.id}>
          <Radio.Root value={entry.id} disabled={entry.included} aria-label={entry.name} className="skill-collection-radio">
            <Radio.Indicator />
          </Radio.Root>
          <span>{entry.name}</span>
          {entry.included && <small className="quiet">Already added</small>}
        </label>)}
      </RadioGroup> : <p className="quiet">No collections yet.</p>}
      <div className="skill-actions">
        <div className="controls">
          <Button type="button" variant="ghost" disabled={busy} onClick={back}>Cancel</Button>
          {!creating && <Button type="button" variant="outline" onClick={() => setCreating(true)}>Create collection</Button>}
        </div>
        {(creating || entries.length > 0) && <Button type="submit" disabled={busy || (creating ? !name.trim() : !target)}>
          {creating ? "Create collection" : "Add to collection"}
        </Button>}
      </div>
    </form>
  </article>;
}

interface TreeNode {
  children: Map<string, TreeNode>;
  file?: PreviewFile;
}

function FileTree({ files, selected, onSelect }: { files: PreviewFile[]; selected: string; onSelect(path: string): void }) {
  const tree = useMemo(() => {
    const root: TreeNode = { children: new Map() };
    for (const file of files) {
      let node = root;
      for (const part of file.path.split("/")) {
        const next = node.children.get(part) ?? { children: new Map() };
        node.children.set(part, next);
        node = next;
      }
      node.file = file;
    }
    return root;
  }, [files]);

  function render(node: TreeNode) {
    return <ul>
      {[...node.children].map(([name, child]) => <li key={name}>
        {child.file && child.children.size === 0 ? <Button variant="ghost" size="sm" aria-pressed={selected === child.file.path}
          aria-label={child.file.path} onClick={() => onSelect(child.file!.path)}><FileText data-icon="inline-start" />{name}</Button>
          : <details open><summary><Folder size={14} aria-hidden="true" />{name}</summary>{render(child)}</details>}
      </li>)}
    </ul>;
  }

  return <nav className="skill-tree" aria-label="Skill files">{render(tree)}</nav>;
}
