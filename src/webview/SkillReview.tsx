import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Plus, ShieldCheck, Star } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { PublicMetadata } from "../host/catalog";
import type { PreviewFileContent, SkillPreview } from "../host/preview";
import type { SavedAction, SavedState } from "../host/saved";
import type { InstalledSkill } from "../shared/contracts";
import { request } from "./bridge";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { countLabel, GitHubStarCount, messageFor, Notice } from "./feedback";
import { SkillAudit, SkillInspector } from "./SkillInspector";
import { skillKey, type SkillSelection } from "./skill-types";
import { pollMissingMetric } from "./use-visible-metrics";

export type SkillView = "summary" | "files" | "audit" | "collection";

interface Props {
  active: boolean;
  skill: SkillSelection;
  installed?: InstalledSkill;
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
  backLabel: string;
  onInstall(): void;
}

export function SkillReview({ active, skill, installed, stars, view, savedState, savedError, openButton, onOpen,
  onSaved, onRetrySaved, onView, onBack, backLabel, onInstall }: Props) {
  const [metadata, setMetadata] = useState<PublicMetadata>();
  const [directStars, setDirectStars] = useState<number | null>();
  const [preview, setPreview] = useState<SkillPreview>();
  const [localSummary, setLocalSummary] = useState<{ item: InstalledSkill; text: string | null }>();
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
  const auditTrigger = useRef<HTMLButtonElement>(null);
  const collectionTrigger = useRef<HTMLButtonElement>(null);
  const key = skillKey(skill.ref);
  const favorite = savedState?.favorites.some((entry) => skillKey(entry) === key) ?? false;
  const hasStars = typeof stars === "number" || typeof directStars === "number";

  useEffect(() => {
    if (!active || view !== "audit" || metadata) return;
    const controller = new AbortController();
    void request<PublicMetadata>("metadata", { skill: skill.ref, catalogId: skill.catalog?.id }, controller.signal)
      .then(setMetadata, () => {
        if (!controller.signal.aborted) setMetadata({ visibility: "unknown", stars: null, audits: null, catalogUrl: null });
      });
    return () => controller.abort();
  }, [active, view, skill, metadata]);

  useEffect(() => {
    if (!active || hasStars || view === "audit" || view === "collection") return;
    const controller = new AbortController();
    pollMissingMetric(controller.signal,
      () => request<number | null>("metadata", { sourceOnly: skill.ref.sourceId }, controller.signal), setDirectStars,
      (count) => count === null && skill.ref.source.startsWith("https://github.com/"), null);
    return () => controller.abort();
  }, [active, hasStars, view, skill.ref.source, skill.ref.sourceId]);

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

  const installedSummary = view === "summary" ? installed : undefined;
  useEffect(() => {
    if (!active || !installedSummary) return;
    const controller = new AbortController();
    void request<{ summary?: string | null }>("readInstalled", {
      scope: installedSummary.scope, name: installedSummary.name, path: "SKILL.md",
    }, controller.signal).then(
      ({ summary }) => { if (!controller.signal.aborted) setLocalSummary({ item: installedSummary, text: summary ?? null }); },
      () => { if (!controller.signal.aborted) setLocalSummary({ item: installedSummary, text: null }); },
    );
    return () => controller.abort();
  }, [active, installedSummary]);

  const needsFiles = !installedSummary && (!skill.summary || view === "files");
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
  const summary = installedSummary ? localSummary?.item === installedSummary && localSummary.text
    : preview?.summary ?? skill.summary;
  const summaryLoading = installedSummary ? localSummary?.item !== installedSummary : loading;
  const summaryContent = summary ? <p>{summary}</p> : summaryLoading
    ? <LoadingPlaceholder label="Loading the skill summary" kind="document" rows={2} />
    : <p>Summary unavailable. Review SKILL.md for skill instructions.</p>;
  const repositoryUrl = skill.repositoryUrl ?? (/^https?:\/\//u.test(skill.ref.source)
    ? skill.ref.source.split("#")[0]?.replace(/\.git$/u, "") : undefined);
  const installCount = skill.catalog?.installs;
  const starCount = metadata?.stars ?? stars ?? directStars ??
    (metadata?.stars === null || stars === null || directStars === null ? null : undefined);

  const favoriteButton = <Button className="favorite-toggle" variant="outline" size="lg" disabled={saving || !savedState}
    aria-label={favorite ? "Remove from favorites" : "Save skill"} aria-pressed={favorite}
    onClick={() => void save({ type: favorite ? "favorite.remove" : "favorite.add", skill: skill.ref })}>
    <Star data-icon="inline-start" fill={favorite ? "currentColor" : "none"}
      className={favorite ? "favorite-mark" : undefined} />
    {favorite ? "Saved" : "Save skill"}
  </Button>;

  function backToFiles(trigger: RefObject<HTMLButtonElement | null>) {
    setSaveError("");
    onView("files");
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  const actionError = saveError && <Notice error title="Could not complete the action" detail={saveError} />;
  const feedback = actionError || (saveResult && <span className="quiet" role="status">{saveResult}</span>);

  if (view === "summary") {
    return <article className="detail discover-summary" aria-label={`About ${title}`}>
      <div className="skill-heading">
        <div className="controls"><h3>{title}</h3>{installedSummary && <Badge variant="secondary">Installed</Badge>}</div>
        <p className="quiet">{skill.ref.sourceId}</p>
      </div>
      <div className="skill-summary-text">
        <h4 className="compact-summary-label">Summary</h4>
        {summaryContent}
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
      onCancel={() => backToFiles(collectionTrigger)}
      onSave={async (action, collection) => {
        if (await save(action, `Added to ${collection}.`)) backToFiles(collectionTrigger);
      }} />;
  }

  if (view === "audit") {
    return <SkillAudit name={`${title} · ${skill.ref.sourceId}`} metadata={metadata} loading={!metadata}
      heading={heading} onBack={() => backToFiles(auditTrigger)} onOpen={openExternal} feedback={actionError} />;
  }

  return <SkillInspector title={title} source={skill.ref.sourceId} summary={summaryContent} stars={starCount}
    installs={installCount} backLabel={backLabel} onBack={onBack} heading={heading}
    files={{
      paths: preview?.files,
      listing: !preview && !previewError,
      reading: loadingFile,
      selected: filePath,
      content: document?.name === filePath ? document.content : undefined,
      revision: preview && { title: preview.skillPath, label: `${preview.skillPath} · ${preview.revision.slice(0, 10)}` },
      onSelect: (path) => void chooseFile(path),
      onOpen: (path) => {
        if (!preview) return;
        setSaveError("");
        void request("openPreviewFile", { id: preview.id, path }).catch((failure) => setSaveError(messageFor(failure)));
      },
    }}
    actions={<>
      <Button ref={auditTrigger} variant="outline" size="lg" onClick={() => onView("audit")}>
        <ShieldCheck data-icon="inline-start" />View audit
      </Button>
      {favoriteButton}
      <Button ref={collectionTrigger} variant="outline" size="lg" disabled={saving || !savedState} onClick={() => {
        setSaveError("");
        setSaveResult("");
        onView("collection");
      }}><Plus data-icon="inline-start" />Add to collection</Button>
    </>}
    primary={<Button size="lg" onClick={onInstall}>Install skill</Button>}
    feedback={<>
      {savedError && <div className="controls">
        <Notice error title="Could not load your saved skills and collections" detail={savedError} />
        <Button variant="outline" onClick={onRetrySaved}>Reload saved items</Button>
      </div>}
      {feedback}
      {(previewError || fileError) && <div className="controls">
        <Notice error title="File preview unavailable" detail={fileError || previewError} />
        <Button variant="outline" onClick={refreshFiles}>Reload skill files</Button>
      </div>}
    </>}
    aside={<>
      <h3>Security audit</h3>
      <strong>Provider reports</strong>
      <p className="quiet">Review the findings published by Skills.sh and its audit partners.</p>
      {repositoryUrl && <Button variant="outline" size="lg" className="justify-self-start" onClick={() => openExternal(repositoryUrl)}>
        Open repository
      </Button>}
    </>} />;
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
    <BackButton disabled={busy} onClick={back}>{creating ? "Back to collections" : "Back to skill"}</BackButton>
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
