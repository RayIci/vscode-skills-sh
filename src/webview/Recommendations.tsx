import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Recommendation, RecommendationsData, RepositoryRecommendation } from "../shared/recommendations";
import { request } from "./bridge";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { EmptyState, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";

const all = "";

export function Recommendations({ active, onCatalog, onDiscover, onInstallRepository }: {
  active: boolean;
  onCatalog(skill: SkillSelection): void;
  onDiscover(): void;
  onInstallRepository(repository: RepositoryRecommendation, trigger: HTMLButtonElement): void;
}) {
  const [data, setData] = useState<RecommendationsData>();
  const [category, setCategory] = useState(all);
  const [tool, setTool] = useState<Extract<Recommendation, { kind: "tool" }>>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const previous = useRef<string | undefined>(undefined);
  const overview = useRef<HTMLElement>(null);
  const previousRepositoryFocus = useRef<{ id: string; control: HTMLButtonElement } | undefined>(undefined);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setFailure("");
    void request<RecommendationsData>("recommendations", undefined, controller.signal).then((initial) => {
      if (controller.signal.aborted) return;
      setData(initial);
      void request<RecommendationsData>("recommendations", { refresh: true }, controller.signal)
        .then((updated) => {
          if (controller.signal.aborted) return;
          const control = document.activeElement;
          if (control instanceof HTMLButtonElement && control.dataset.repositoryId && overview.current?.contains(control)) {
            previousRepositoryFocus.current = { id: control.dataset.repositoryId, control };
          }
          setData(updated);
        }, () => undefined);
    }, (error) => { if (!controller.signal.aborted) setFailure(messageFor(error)); });
    return () => controller.abort();
  }, [active, retry]);

  useLayoutEffect(() => {
    const previous = previousRepositoryFocus.current;
    previousRepositoryFocus.current = undefined;
    if (!active || !previous || previous.control.isConnected || document.activeElement !== document.body) return;
    const replacement = overview.current?.querySelector<HTMLButtonElement>(`[data-repository-id="${CSS.escape(previous.id)}"]`)
      ?? overview.current?.querySelector("h2");
    replacement?.focus({ preventScroll: true });
  }, [active, data]);

  useEffect(() => {
    if (tool) heading.current?.focus();
    else if (active && previous.current) {
      const row = list.current?.querySelector<HTMLButtonElement>(`[data-recommendation-id="${CSS.escape(previous.current)}"]`);
      row?.focus({ preventScroll: true });
    }
  }, [tool, active]);

  const items = data?.bundled;
  const sections = data?.sections.filter((section) => section.entries.length);
  const categories = [...new Set(items?.map((item) => item.category))];
  const results = items?.filter((item) => !category || item.category === category);

  if (tool) return <section className="section route-enter" aria-labelledby="recommendation-title">
    <BackButton onClick={() => { setTool(undefined); setFailure(""); }}>Back to {category || "recommendations"}</BackButton>
    <div className="section-header">
      <div><h2 id="recommendation-title" tabIndex={-1} ref={heading}>{tool.title}</h2>
        <div className="controls"><Badge variant="outline">Tool</Badge><Badge variant="outline">{tool.category}</Badge></div>
      </div>
    </div>
    <p className="max-w-prose">{tool.description}</p>
    <p className="quiet">{new URL(tool.url).hostname}</p>
    {failure && <Notice error title="Documentation could not be opened" detail={failure} />}
    <Button size="lg" variant="outline" className="justify-self-start" onClick={async () => {
      setFailure("");
      try { await request("openExternal", { url: tool.url }); }
      catch (error) { setFailure(messageFor(error)); }
    }}><ExternalLink data-icon="inline-start" />Open official documentation</Button>
  </section>;

  return <section className="section recommendations" ref={overview} aria-labelledby="recommendations-title">
    <div className="section-header">
      <h2 id="recommendations-title" tabIndex={-1}>Recommendations</h2>
    </div>
    {failure && <div className="stack">
      <Notice error title="Recommendations unavailable" detail={failure} />
      <Button className="justify-self-start" variant="outline" onClick={() => setRetry((value) => value + 1)}>Retry</Button>
    </div>}
    {!data && !failure && <div aria-busy="true"><LoadingPlaceholder label="Loading recommendations" /></div>}
    {data && !items?.length && !sections?.length && <div className="quiet-empty">
      <EmptyState title="No recommendations yet" detail="Browse the Skills.sh catalog while the curated list is being prepared." />
      <Button size="lg" onClick={onDiscover}>Discover skills</Button>
    </div>}
    {sections?.map(({ id, title, entries }) => <section key={id} aria-labelledby={`recommendation-section-${id}`}>
      <h3 id={`recommendation-section-${id}`} className="split-title">{title}</h3>
      <ul className="rows" aria-labelledby={`recommendation-section-${id}`}>
        {entries.map((item) => <li className="skill-row recommendation-row recommended-repository" key={item.id}>
          <div className="row-primary">
            <strong>{item.title}</strong>
            <small>{item.repository}</small>
            <p className="quiet">{item.description}</p>
          </div>
          <Button variant="outline" data-repository-id={item.id} aria-label={`Install ${item.title}`}
            onClick={(event) => onInstallRepository(item, event.currentTarget)}>Install</Button>
        </li>)}
      </ul>
    </section>)}
    {!!items?.length && <>
      <ToggleGroup className="controls" aria-label="Category" value={[category]}
        onValueChange={(values) => setCategory(values[0] ?? all)}>
        {[all, ...categories].map((value) => (
          <Toggle key={value} value={value} render={<Button size="sm" variant={category === value ? "secondary" : "outline"} />}>
            {value || "All categories"}
          </Toggle>
        ))}
      </ToggleGroup>
      <ul className="rows" aria-label="Recommendations" ref={list}>
        {results?.map((item) => <li key={item.id}>
          <button className="skill-row recommendation-row" type="button" data-recommendation-id={item.id} onClick={() => {
            previous.current = item.id;
            if (item.kind === "tool") setTool(item);
            else onCatalog({ ref: item.skill, title: item.title, summary: item.description });
          }}>
            <span className="row-primary"><strong>{item.title}</strong><small>{item.description}</small></span>
            <Badge variant="outline">{item.kind === "skill" ? "Skill" : "Tool"}</Badge>
            <span className="quiet">{item.category}</span>
            <ChevronRight aria-hidden="true" size={15} />
          </button>
        </li>)}
      </ul>
    </>}
  </section>;
}
