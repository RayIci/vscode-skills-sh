import { ChevronRight, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CatalogSearch, CatalogSkill } from "../host/catalog";
import type { FolderInfo } from "../shared/protocol";
import { request } from "./bridge";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { countLabel, EmptyState, messageFor, Notice } from "./feedback";
import { InstallReview } from "./InstallReview";
import { SkillReview } from "./SkillReview";
import type { SkillSelection } from "./skill-types";

interface RepositoryResults {
  repository: { sourceId: string; source: string };
  skills: SkillSelection[];
}

interface Props {
  query: string;
  onQuery(value: string): void;
  folders: FolderInfo[];
  folder?: FolderInfo;
  trusted: boolean;
  externalSkill?: SkillSelection;
  onInstalled(): void;
}

export function Discover({ query, onQuery, folders, folder, trusted, externalSkill, onInstalled }: Props) {
  const [items, setItems] = useState<SkillSelection[]>([]);
  const [stars, setStars] = useState<Record<string, number | null>>({});
  const [selected, setSelected] = useState<SkillSelection>();
  const [detail, setDetail] = useState(false);
  const [mode, setMode] = useState<"catalog" | "repository">("catalog");
  const [repositoryText, setRepositoryText] = useState("");
  const [repository, setRepository] = useState<RepositoryResults>();
  const [repoStatus, setRepoStatus] = useState<"idle" | "loading" | "ready">("idle");
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [error, setError] = useState("");
  const [repoError, setRepoError] = useState("");
  const [saved, setSaved] = useState("");
  const [install, setInstall] = useState<SkillSelection>();
  const [refresh, setRefresh] = useState(0);
  const pendingRepository = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!externalSkill) return;
    setSelected(externalSkill);
    setDetail(true);
    setInstall(externalSkill.destinationHint ? externalSkill : undefined);
    setSaved("");
  }, [externalSkill]);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const result = await request<CatalogSearch>("search", { query: query.trim() || "design" }, controller.signal);
        if (result.status !== "ok") throw new Error("Skills.sh search is unavailable.");
        const rows = result.skills.map(toSelection);
        setItems(rows);
        setStatus("ready");
        for (const source of new Set(rows.flatMap((item) => item.catalog ? [item.catalog.source] : []))) {
          void request<number | null>("metadata", { sourceOnly: source }, controller.signal).then(
            (count) => setStars((current) => ({ ...current, [source]: count })),
            () => {},
          );
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        setItems([]);
        setStatus("ready");
        setError(messageFor(failure));
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, refresh]);

  useEffect(() => () => pendingRepository.current?.abort(), []);

  async function listRepository(event: React.FormEvent) {
    event.preventDefault();
    if (!repositoryText.trim()) return;
    pendingRepository.current?.abort();
    const controller = new AbortController();
    pendingRepository.current = controller;
    setRepoError("");
    setSaved("");
    setRepoStatus("loading");
    setRepository(undefined);
    setSelected(undefined);
    setDetail(false);
    try {
      const result = await request<RepositoryResults>("repository", { source: repositoryText }, controller.signal);
      setRepository(result);
      setRepoStatus("ready");
      void request<number | null>("metadata", { sourceOnly: result.repository.sourceId }, controller.signal).then(
        (count) => setStars((current) => ({ ...current, [result.repository.sourceId]: count })),
        () => {},
      );
    } catch (failure) {
      if (controller.signal.aborted) return;
      setRepoStatus("ready");
      setRepoError(messageFor(failure));
    }
  }

  function chooseSkill(skill: SkillSelection) {
    setSelected(skill);
    setDetail(true);
    setSaved("");
  }

  function catalogMode() {
    pendingRepository.current?.abort();
    setMode("catalog");
    setSelected(undefined);
    setDetail(false);
    setSaved("");
  }

  if (install) {
    return <InstallReview skill={install} folders={folders} folder={folder} trusted={trusted}
      onBack={() => setInstall(undefined)} onInstalled={onInstalled} />;
  }

  const rows = mode === "repository" ? repository?.skills ?? [] : items;
  const display = selected ?? (mode === "catalog" ? rows[0] : undefined);
  return <section className="section" aria-labelledby="discover-heading">
    <div className="section-header"><h2 id="discover-heading">Discover</h2></div>
    {mode === "repository" ? (
      <form className="toolbar" onSubmit={listRepository}>
        <label className="field">Repository
          <Input value={repositoryText} onChange={(event) => setRepositoryText(event.target.value)} maxLength={2000}
            placeholder="owner/repository or a Git URL" />
        </label>
        <Button type="submit" disabled={!repositoryText.trim() || repoStatus === "loading"}>List skills</Button>
        <Button type="button" variant="ghost" onClick={catalogMode}>Back to search</Button>
      </form>
    ) : (
      <div className="toolbar">
        <label className="field">Search Skills.sh
          <div className="search">
            <Search aria-hidden="true" />
            <Input type="search" value={query} maxLength={180} placeholder="Search by skill name or keyword"
              onChange={(event) => { onQuery(event.target.value); setSelected(undefined); setDetail(false); }} />
          </div>
        </label>
        <Button variant="outline" onClick={() => {
          setMode("repository"); setSelected(undefined); setDetail(false); setSaved("");
        }}>Add repository</Button>
      </div>
    )}
    {saved && <Notice title={saved} />}
    {repository && mode === "repository" && (
      <div className="controls">
        <strong>{repository.repository.sourceId}</strong>
        <Button variant="outline" onClick={async () => {
          try {
            await request("save", { type: "repository.add", repository: repository.repository });
            setSaved("Repository bookmarked");
          } catch (failure) { setSaved(messageFor(failure)); }
        }}>Save repository</Button>
      </div>
    )}
    {mode === "catalog" && error && <div className="stack">
      <Notice error title="Search unavailable" detail={error} />
      <Button className="justify-self-start" variant="outline" onClick={() => setRefresh((old) => old + 1)}>Retry search</Button>
    </div>}
    {mode === "repository" && repoError && <Notice error title="Could not list repository" detail={repoError} />}
    {((mode === "catalog" && status === "loading") || (mode === "repository" && repoStatus === "loading")) && (
      <p className="quiet" role="status">{mode === "catalog" ? "Loading skills…" : "Listing repository skills…"}</p>
    )}
    {!rows.length && !display && ((mode === "catalog" && status === "ready" && !error) || (mode === "repository" && repoStatus === "ready" && !repoError)) && (
      <EmptyState title="No skills found" detail={mode === "catalog" ? "Try a broader search or add a repository." : "This repository did not list any compatible skills."} />
    )}
    {(!!rows.length || display) && <div className={`split${detail ? " has-selection" : ""}`}>
      <div className="discover-results">
        <h3 className="split-title">{mode === "catalog" ? (query ? "Search results" : "Browse skills") : "Repository skills"}</h3>
        <ul className="rows" aria-label="Skills">
          {rows.map((item) => (
            <li key={item.catalog?.id ?? item.ref.name}>
              <button type="button" className="skill-row" aria-pressed={display?.ref === item.ref}
                onClick={() => chooseSkill(item)}>
                <span className="row-primary"><strong>{item.title ?? item.ref.name}</strong><small>{item.ref.sourceId}</small></span>
                <span className="metric">{countLabel(item.catalog?.installs, "installs")}</span>
                <span className="metric">{countLabel(stars[item.catalog?.source ?? item.ref.sourceId], "GitHub stars")}</span>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
      {display && <div className="discover-detail">
        <Button className="compact-back mb-2" variant="ghost" onClick={() => setDetail(false)}>Back to results</Button>
        <SkillReview key={display.ref.source + "@" + display.ref.name} skill={display}
          stars={stars[display.catalog?.source ?? display.ref.sourceId]} onInstall={() => setInstall(display)} />
      </div>}
    </div>}
  </section>;
}

function toSelection(skill: CatalogSkill): SkillSelection {
  return {
    catalog: skill,
    title: skill.name,
    ref: { sourceId: skill.source, name: skill.skillName, source: `https://github.com/${skill.source}.git` },
  };
}
