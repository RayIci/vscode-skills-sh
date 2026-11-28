import { useEffect, useState } from "react";
import type { Recommendation } from "../shared/recommendations";
import { request } from "./bridge";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { EmptyState, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";

export function Recommendations({ active, onCatalog }: { active: boolean; onCatalog(skill: SkillSelection): void }) {
  const [items, setItems] = useState<Recommendation[]>();
  const [category, setCategory] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void request<Recommendation[]>("recommendations", undefined, controller.signal)
      .then(setItems, (failure) => { if (!controller.signal.aborted) setError(messageFor(failure)); });
    return () => controller.abort();
  }, [active]);

  const categories = [...new Set(items?.map((item) => item.category))];
  const results = items?.filter((item) => !category || item.category === category);
  return <section className="section">
    <h2>Recommendations</h2>
    {error && <Notice error title="Recommendations unavailable" detail={error} />}
    {!items && !error && <p className="quiet" role="status">Loading recommendations…</p>}
    {items?.length === 0 && <EmptyState title="No recommendations yet" detail="Explore Skills.sh from Discover while the list is being curated." />}
    {!!items?.length && <>
      <label className="field max-w-52">Category
        <select value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">All categories</option>
          {categories.map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      <ul className="rows">
        {results?.map((item) => <li className="skill-row" key={item.id}>
          <span className="row-primary"><strong>{item.title}</strong><small>{item.description}</small></span>
          <Badge variant="outline">{item.kind === "skill" ? "Skill" : "Tool"}</Badge>
          {item.kind === "skill"
            ? <Button variant="outline" onClick={() => onCatalog({ ref: item.skill, title: item.title, summary: item.description })}>Review skill</Button>
            : <Button variant="outline" onClick={() => void request("openExternal", { url: item.url }).catch((failure) => setError(messageFor(failure)))}>Open documentation</Button>}
        </li>)}
      </ul>
    </>}
  </section>;
}
