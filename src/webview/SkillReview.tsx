import { FileText, ShieldCheck, Star } from "lucide-react";
import { useEffect, useState } from "react";
import type { PublicMetadata } from "../host/catalog";
import type { PreviewFileContent, SkillPreview } from "../host/preview";
import type { SavedState } from "../host/saved";
import { request } from "./bridge";
import { Button } from "./components/ui/button";
import { countLabel, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";

interface Props {
  skill: SkillSelection;
  stars?: number | null;
  onInstall(): void;
}

export function SkillReview({ skill, stars, onInstall }: Props) {
  const [metadata, setMetadata] = useState<PublicMetadata>();
  const [preview, setPreview] = useState<SkillPreview>();
  const [previewError, setPreviewError] = useState("");
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<"summary" | "files" | "audit">("summary");
  const [document, setDocument] = useState<{ name: string; content: PreviewFileContent }>();
  const [favorite, setFavorite] = useState(false);
  const [saveResult, setSaveResult] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void request<PublicMetadata>("metadata", { skill: skill.ref, catalogId: skill.catalog?.id }, controller.signal)
      .then(setMetadata, () => {});
    void request<SavedState>("readSaved", undefined, controller.signal).then((data) => {
      setFavorite(data.favorites.some((entry) => entry.sourceId === skill.ref.sourceId && entry.name === skill.ref.name && entry.ref === skill.ref.ref));
    }, () => {});
    return () => controller.abort();
  }, [skill]);

  useEffect(() => {
    if (!preview) return;
    const id = preview.id;
    return () => { void request("closePreview", { id }).catch(() => {}); };
  }, [preview]);

  useEffect(() => {
    if (skill.summary && view !== "files") return;
    if (preview) return;
    const controller = new AbortController();
    setLoading(true);
    setPreviewError("");
    void request<SkillPreview>("preview", { skill: skill.ref }, controller.signal).then((result) => {
      setPreview(result);
      setDocument({ name: "SKILL.md", content: result.document });
    }, (error) => {
      if (!controller.signal.aborted) setPreviewError(messageFor(error));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [skill, retry, view === "files" && !!skill.summary]);

  function openFiles() {
    setView("files");
    if (!loading && previewError) setRetry((value) => value + 1);
  }

  async function chooseFile(path: string) {
    if (!preview) return;
    setPreviewError("");
    try {
      const content = await request<PreviewFileContent>("previewFile", { id: preview.id, path });
      setDocument({ name: path, content });
    } catch (error) { setPreviewError(messageFor(error)); }
  }

  async function toggleSaved() {
    try {
      await request("save", { type: favorite ? "favorite.remove" : "favorite.add", skill: skill.ref });
      setFavorite(!favorite);
      setSaveResult(favorite ? "Removed from favorites." : "Added to favorites.");
    } catch (error) { setSaveResult(messageFor(error)); }
  }

  return <article className="detail">
    <div className="stack"><h3>{skill.title ?? skill.ref.name}</h3><span className="quiet">{skill.ref.sourceId}</span></div>
    <div className="counts">
      <span className="metric">{countLabel(skill.catalog?.installs, "installs")}</span>
      <span className="metric">{countLabel(metadata?.stars ?? stars, "GitHub stars")}</span>
    </div>
    {view === "summary" && <div className="stack">
      <h4>Summary</h4>
      <p>{preview?.summary ?? skill.summary ?? (loading ? "Loading the skill summary…" : "Summary unavailable. Review SKILL.md for skill instructions.")}</p>
    </div>}
    {view === "files" && <div className="stack">
      {loading && <p role="status" className="quiet">Loading skill files…</p>}
      {previewError && <Notice error title="File preview unavailable" detail={previewError} />}
      {preview && <>
        <span className="quiet">{preview.skillPath} · {preview.revision.slice(0, 10)}</span>
        <div className="file-list" aria-label="Skill files">
          {preview.files.map((file) => <Button key={file.path} variant="ghost" size="sm"
            onClick={() => void chooseFile(file.path)} aria-pressed={document?.name === file.path}>{file.path}</Button>)}
        </div>
      </>}
      {document && <>
        <h4>{document.name}</h4>
        {document.content.kind === "text" ? <pre className="skill-document">{document.content.text}</pre> :
          <p className="quiet">This file cannot be previewed ({document.content.kind}).</p>}
      </>}
    </div>}
    {view === "audit" && <div className="stack">
      <h4>Security audit</h4>
      {metadata?.audits?.length ? <ul className="rows">
        {metadata.audits.map((audit) => <li className="skill-row" key={audit.provider}>
          <span className="row-primary"><strong>{audit.provider}</strong><small>{audit.risk}{audit.analyzedAt ? ` · ${audit.analyzedAt.slice(0, 10)}` : ""}</small></span>
          {audit.url && <Button variant="outline" size="sm" onClick={() => void request("openExternal", { url: audit.url }).catch((error) => setSaveResult(messageFor(error)))}>Open report</Button>}
        </li>)}
      </ul> : <p className="quiet">Published audit results are unavailable.</p>}
      {metadata?.catalogUrl && <Button variant="outline" onClick={() => void request("openExternal", { url: metadata.catalogUrl }).catch((error) => setSaveResult(messageFor(error)))}>Open on Skills.sh</Button>}
    </div>}
    <div className="controls" aria-label="Skill details">
      {view !== "summary" && <Button variant="ghost" onClick={() => setView("summary")}>Summary</Button>}
      <Button variant={view === "files" ? "secondary" : "outline"} onClick={() => void openFiles()}><FileText data-icon="inline-start" />Review SKILL.md</Button>
      <Button variant={view === "audit" ? "secondary" : "outline"} onClick={() => setView("audit")}><ShieldCheck data-icon="inline-start" />View audit</Button>
      {/^(?:https?:\/\/)/i.test(skill.ref.source) && <Button variant="ghost" onClick={() => void request("openExternal", { url: skill.ref.source }).catch((error) => setSaveResult(messageFor(error)))}>Open repository</Button>}
    </div>
    <div className="controls justify-between">
      <Button variant="outline" onClick={() => void toggleSaved()} aria-pressed={favorite}><Star data-icon="inline-start" />{favorite ? "Unfavorite" : "Save skill"}</Button>
      <Button onClick={onInstall}>Install skill</Button>
    </div>
    {saveResult && <span className="quiet" role="status">{saveResult}</span>}
  </article>;
}
