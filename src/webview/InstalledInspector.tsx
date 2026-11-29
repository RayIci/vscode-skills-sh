import { ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PublicMetadata } from "../host/catalog";
import type { PreviewFile, PreviewFileContent } from "../host/preview";
import type { InstalledSkill, SkillRef } from "../shared/contracts";
import { request } from "./bridge";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Button } from "./components/ui/button";
import { messageFor, Notice } from "./feedback";
import { SkillAudit, SkillInspector } from "./SkillInspector";

type LocalDocument = PreviewFileContent & { summary?: string | null };

export function InstalledInspector({ item, upstream, file, onSelect, stars, installs, status, actions, primary, feedback,
  backLabel, onBack }: {
  item: InstalledSkill;
  upstream?: SkillRef;
  file: string;
  onSelect(path: string): void;
  stars?: number | null;
  installs?: number | null;
  status: ReactNode;
  actions: ReactNode;
  primary?: ReactNode;
  feedback?: ReactNode;
  backLabel: string;
  onBack(): void;
}) {
  const [paths, setPaths] = useState<PreviewFile[]>();
  const [main, setMain] = useState<LocalDocument>();
  const [selected, setSelected] = useState<{ path: string; content: LocalDocument }>();
  const [listingError, setListingError] = useState("");
  const [mainError, setMainError] = useState("");
  const [fileError, setFileError] = useState("");
  const [actionError, setActionError] = useState("");
  const [reload, setReload] = useState(0);
  const [audit, setAudit] = useState(false);
  const [metadata, setMetadata] = useState<PublicMetadata>();
  const [metadataDone, setMetadataDone] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const auditButton = useRef<HTMLButtonElement>(null);
  const hasFiles = item.status !== "missing" && !!item.path;
  const source = upstream?.source;
  const sourceId = upstream?.sourceId;
  const name = upstream?.name;
  const explicitRef = upstream?.ref;
  const sourcePath = upstream?.path;

  useEffect(() => {
    heading.current?.focus();
  }, [audit]);

  useEffect(() => {
    if (!hasFiles) return;
    const controller = new AbortController();
    const target = { scope: item.scope, name: item.name };
    setPaths(undefined);
    setMain(undefined);
    setListingError("");
    setMainError("");
    void request<PreviewFile[]>("inventoryFiles", target, controller.signal).then(setPaths, (failure) => {
      if (!controller.signal.aborted) setListingError(messageFor(failure));
    });
    void request<LocalDocument>("readInstalled", { ...target, path: "SKILL.md" }, controller.signal).then(setMain, (failure) => {
      if (!controller.signal.aborted) setMainError(messageFor(failure));
    });
    return () => controller.abort();
  }, [hasFiles, item.scope, item.name, reload]);

  useEffect(() => {
    setSelected(undefined);
    setFileError("");
    if (!hasFiles || file === "SKILL.md") return;
    const controller = new AbortController();
    void request<LocalDocument>("readInstalled", { scope: item.scope, name: item.name, path: file }, controller.signal)
      .then((content) => { if (!controller.signal.aborted) setSelected({ path: file, content }); }, (failure) => {
        if (!controller.signal.aborted) setFileError(messageFor(failure));
      });
    return () => controller.abort();
  }, [file, hasFiles, item.scope, item.name, reload]);

  useEffect(() => {
    if (!audit || metadataDone || !source || !sourceId || !name) return;
    const controller = new AbortController();
    void request<PublicMetadata>("metadata", {
      skill: { source, sourceId, name, ref: explicitRef, path: sourcePath },
    }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setMetadata(result);
    }, () => {}).finally(() => { if (!controller.signal.aborted) setMetadataDone(true); });
    return () => controller.abort();
  }, [audit, metadataDone, source, sourceId, name, explicitRef, sourcePath]);

  function openExternal(url: string) {
    setActionError("");
    void request("openExternal", { url }).catch((failure) => setActionError(messageFor(failure)));
  }

  if (audit) return <SkillAudit name={`${item.name} · ${item.source ?? "Installed skill"}`} heading={heading}
    metadata={metadata} loading={!!upstream && !metadataDone} onOpen={openExternal} onBack={() => {
      setAudit(false);
      setActionError("");
      requestAnimationFrame(() => auditButton.current?.focus({ preventScroll: true }));
    }} feedback={actionError && <Notice error title="Could not open the report" detail={actionError} />} />;

  const summary = main?.summary ? <p>{main.summary}</p> : hasFiles && !main && !mainError
    ? <LoadingPlaceholder label="Loading the skill summary" kind="document" rows={2} />
    : <p className="quiet">Review the installed SKILL.md for instructions.</p>;
  const content = file === "SKILL.md" ? main : selected?.path === file ? selected.content : undefined;
  const problem = listingError || (file === "SKILL.md" ? mainError : fileError);
  const repositoryUrl = source && /^https?:\/\//u.test(source) ? source.split("#")[0]?.replace(/\.git$/u, "") : undefined;

  return <SkillInspector title={item.name} source={item.source ?? undefined} heading={heading} status={status}
    summary={summary} stars={stars} installs={installs} backLabel={backLabel} onBack={onBack}
    files={{
      paths, selected: file, content, onSelect,
      listing: hasFiles && !paths && !listingError,
      reading: hasFiles && !content && !problem,
      revision: item.path ? { label: item.path, title: item.path } : undefined,
      canOpen: (file) => file.kind === "file" || file.kind === "oversized",
      onOpen: (path) => {
        setActionError("");
        void request("openInstalled", { scope: item.scope, name: item.name, path })
          .catch((failure) => setActionError(messageFor(failure)));
      },
    }}
    actions={<>
      <Button ref={auditButton} variant="outline" size="lg" onClick={() => {
        setActionError("");
        setAudit(true);
      }}><ShieldCheck data-icon="inline-start" />View audit</Button>
      {actions}
    </>} primary={primary}
    feedback={<>
      {feedback}
      {problem && <div className="controls">
        <Notice error title="Installed files could not be read" detail={problem} />
        <Button variant="outline" onClick={() => setReload((value) => value + 1)}>Reload skill files</Button>
      </div>}
      {actionError && <Notice error title="Could not open the file or repository" detail={actionError} />}
    </>}
    aside={<>
      <h3>Security audit</h3>
      <p className="quiet">View the published audit for the source skill.</p>
      {repositoryUrl && <Button variant="outline" className="justify-self-start" onClick={() => openExternal(repositoryUrl)}>
        Open repository
      </Button>}
    </>} />;
}
