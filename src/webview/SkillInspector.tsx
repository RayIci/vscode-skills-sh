import { ExternalLink, FileText, Folder } from "lucide-react";
import { useMemo, useRef, type ReactNode, type RefObject } from "react";
import type { PublicMetadata } from "../host/catalog";
import type { PreviewFile, PreviewFileContent } from "../host/preview";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Button } from "./components/ui/button";
import { Skeleton } from "./components/ui/skeleton";
import { GitHubStars, Notice } from "./feedback";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const providerNames: Record<string, string> = { ath: "Gen Agent Trust Hub", socket: "Socket", snyk: "Snyk" };
const documentPath = "SKILL.md";

interface InspectorFiles {
  paths?: PreviewFile[];
  listing: boolean;
  reading: boolean;
  selected: string;
  content?: PreviewFileContent;
  revision?: { label: string; title: string };
  onSelect(path: string): void;
  onOpen(path: string): void;
  canOpen?(file: PreviewFile): boolean;
}

interface Props {
  title: string;
  source?: string;
  summary?: ReactNode;
  status?: ReactNode;
  stars: number | null | undefined;
  installs: number | null | undefined;
  files: InspectorFiles;
  backLabel: string;
  onBack(): void;
  heading?: RefObject<HTMLHeadingElement | null>;
  actions?: ReactNode;
  primary?: ReactNode;
  feedback?: ReactNode;
  aside?: ReactNode;
}

function MetricValue({ value }: { value?: number | null }) {
  if (value === undefined) return <Skeleton className="metric-skeleton" aria-label="Loading count" />;
  return value === null ? <span><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></span>
    : compact.format(value);
}

export function SkillInspector({ title, source, summary, status, stars, installs, files, backLabel, onBack,
  heading, actions, primary, feedback, aside }: Props) {
  const fileHeading = useRef<HTMLHeadingElement>(null);
  const document = useRef<HTMLPreElement>(null);
  const canReview = files.paths?.some((file) => file.path === documentPath);

  function reviewDocument() {
    files.onSelect(documentPath);
    document.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
    fileHeading.current?.focus({ preventScroll: true });
    fileHeading.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  return <article className="section standalone-skill route-enter">
    <BackButton onClick={onBack}>{backLabel}</BackButton>
    <div className="review-heading">
      <div className="skill-heading">
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
        {source && <p className="quiet">{source}</p>}
        {status}
      </div>
      <dl className="review-metrics">
        <div><dd><MetricValue value={installs} /></dd><dt>Skills.sh installs</dt></div>
        <div><dd><MetricValue value={stars} /></dd><dt><GitHubStars label="GitHub repository stars" /></dt></div>
      </dl>
    </div>
    {summary && <div className="review-summary"><h3>Summary</h3>{summary}</div>}
    <div className="skill-actions review-actions">
      <div className="controls">
        <Button variant="outline" size="lg" disabled={!canReview} onClick={reviewDocument}>
          <FileText data-icon="inline-start" />Review SKILL.md
        </Button>
        {actions}
      </div>
      {primary}
    </div>
    {feedback}
    <div className="skill-file-grid">
      <section className="detail review-panel" aria-busy={files.listing}>
        <h3>Skill files</h3>
        {files.listing ? <LoadingPlaceholder label="Loading skill files" kind="tree" /> :
          files.paths?.length ? <FileTree files={files.paths} selected={files.selected} onSelect={files.onSelect}
            onOpen={files.onOpen} canOpen={files.canOpen} /> : <p className="quiet">Files are unavailable.</p>}
      </section>
      <section className="detail review-panel review-document" aria-busy={files.listing || files.reading}>
        <h3 ref={fileHeading} tabIndex={-1}>{files.selected}</h3>
        {files.revision && <p className="quiet review-revision" title={files.revision.title}>{files.revision.label}</p>}
        {files.listing || files.reading
          ? <LoadingPlaceholder label={`Loading ${files.selected}`} kind="document" rows={6} />
          : files.content && (files.content.kind === "text"
            ? <pre ref={document} className="skill-document">{files.content.text}</pre>
            : <p className="quiet">This file cannot be previewed ({files.content.kind}).</p>)}
      </section>
      {aside && <section className="detail review-panel">{aside}</section>}
    </div>
  </article>;
}

export function SkillAudit({ name, metadata, loading, heading, onBack, onOpen, feedback }: {
  name: string;
  metadata?: PublicMetadata;
  loading: boolean;
  heading?: RefObject<HTMLHeadingElement | null>;
  onBack(): void;
  onOpen(url: string): void;
  feedback?: ReactNode;
}) {
  return <article className="section standalone-skill route-enter">
    <BackButton onClick={onBack}>Back to files</BackButton>
    <div className="skill-heading">
      <h2 ref={heading} tabIndex={-1}>Security audit</h2>
      <p className="quiet">{name}</p>
    </div>
    <div aria-busy={loading}>
      {loading ? <LoadingPlaceholder label="Loading published audit" rows={3} />
        : metadata?.audits?.length ? <ul className="rows audit-rows" aria-label="Published audit results">
          {metadata.audits.map((audit) => <li className="skill-row" key={audit.provider}>
            <span className="row-primary"><strong>{providerNames[audit.provider] ?? audit.provider}</strong>
              {audit.analyzedAt && <small>{audit.analyzedAt.slice(0, 10)}</small>}</span>
            <span className="quiet">{audit.risk}</span>
            {audit.url && <Button variant="outline" size="sm" onClick={() => onOpen(audit.url!)}>Open report</Button>}
          </li>)}
        </ul> : <Notice title="Published audit results are unavailable"
          detail="Try the skill’s listing on Skills.sh if a listing is available." />}
    </div>
    {metadata?.catalogUrl && <Button className="justify-self-start" variant="outline" onClick={() => onOpen(metadata.catalogUrl!)}>
      Open on Skills.sh
    </Button>}
    {feedback}
  </article>;
}

interface TreeNode { children: Map<string, TreeNode>; file?: PreviewFile }

function FileTree({ files, selected, onSelect, onOpen, canOpen }: {
  files: PreviewFile[];
  selected: string;
  onSelect(path: string): void;
  onOpen(path: string): void;
  canOpen?: (file: PreviewFile) => boolean;
}) {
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
    return <ul>{[...node.children].map(([name, child]) => {
      const { file } = child;
      const openLabel = file && `Open ${file.path} in VS Code`;
      return <li key={name}>{file && !child.children.size ? <div className="skill-tree-file">
        <Button variant="ghost" size="sm" aria-pressed={selected === file.path} aria-label={file.path}
          onClick={() => onSelect(file.path)}><FileText data-icon="inline-start" />{name}</Button>
        <Button className="skill-tree-open" variant="ghost" size="icon-sm" aria-label={openLabel}
          title={openLabel} disabled={!(canOpen ? canOpen(file) : file.kind === "file")}
          onClick={() => onOpen(file.path)}><ExternalLink aria-hidden="true" /></Button>
      </div> : <details open><summary><Folder size={14} aria-hidden="true" />{name}</summary>{render(child)}</details>}</li>;
    })}</ul>;
  }

  return <nav className="skill-tree" aria-label="Skill files">{render(tree)}</nav>;
}
