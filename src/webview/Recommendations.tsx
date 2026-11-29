import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Recommendation } from "../shared/recommendations";
import { request } from "./bridge";
import { BackButton } from "./components/BackButton";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { EmptyState, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";

const all = "";

export function Recommendations({ active, onCatalog, onDiscover }: {
  active: boolean;
  onCatalog(skill: SkillSelection): void;
  onDiscover(): void;
}) {
  const [items, setItems] = useState<Recommendation[]>();
  const [category, setCategory] = useState(all);
  const [tool, setTool] = useState<Extract<Recommendation, { kind: "tool" }>>();
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setFailure("");
    void request<Recommendation[]>("recommendations", undefined, controller.signal)
      .then(setItems, (error) => { if (!controller.signal.aborted) setFailure(messageFor(error)); });
    return () => controller.abort();
  }, [active, retry]);

  useEffect(() => {
    if (tool) heading.current?.focus();
    else if (active && previous.current) {
      const row = list.current?.querySelector<HTMLButtonElement>(`[data-recommendation-id="${CSS.escape(previous.current)}"]`);
      row?.focus({ preventScroll: true });
    }
  }, [tool, active]);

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

  return <section className="section recommendations" aria-labelledby="recommendations-title">
    <div className="section-header">
      <div><h2 id="recommendations-title">Recommendations</h2>
        {!!items?.length && <p className="quiet">Browse curated skills and tools for agent workflows.</p>}</div>
    </div>
    {failure && <div className="stack">
      <Notice error title="Recommendations unavailable" detail={failure} />
      <Button className="justify-self-start" variant="outline" onClick={() => setRetry((value) => value + 1)}>Retry</Button>
    </div>}
    {!items && !failure && <div aria-busy="true"><LoadingPlaceholder label="Loading recommendations" /></div>}
    {items?.length === 0 && <div className="quiet-empty">
      <EmptyState title="No recommendations yet" detail="Browse the Skills.sh catalog while the curated list is being prepared." />
      <Button size="lg" onClick={onDiscover}>Discover skills</Button>
    </div>}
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
