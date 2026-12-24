import { Checkbox } from "@base-ui/react/checkbox";
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_INSTALL_SKILLS, sanitizeInstallName } from "../shared/skill-identity";
import { request } from "./bridge";
import { LoadingPlaceholder } from "./components/LoadingPlaceholder";
import { Button } from "./components/ui/button";
import { DialogDescription, DialogTitle } from "./components/ui/dialog";
import { EmptyState, messageFor, Notice } from "./feedback";
import type { SkillSelection } from "./skill-types";

export function RepositoryPicker({ source, skills, selection, onListed, onSelection, onContinue, onClose }: {
  source: string;
  skills: SkillSelection[] | undefined;
  selection: SkillSelection[];
  onListed(skills: SkillSelection[]): void;
  onSelection(skills: SkillSelection[]): void;
  onContinue(): void;
  onClose(): void;
}) {
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (skills) return;
    const controller = new AbortController();
    void request<{ skills: SkillSelection[] }>("repository", { source: `https://github.com/${source}` }, controller.signal).then(
      (result) => { if (!controller.signal.aborted) onListed(result.skills); },
      (error) => { if (!controller.signal.aborted) setFailure(messageFor(error)); },
    );
    return () => controller.abort();
  }, [source, skills, retry, onListed]);

  const names = new Set(selection.map(({ ref }) => ref.name));
  const duplicateNames = new Set([...names].map(sanitizeInstallName)).size !== selection.length;
  const caseCounts = new Map<string, number>();
  for (const { ref } of skills ?? []) {
    const key = ref.name.toLowerCase();
    caseCounts.set(key, (caseCounts.get(key) ?? 0) + 1);
  }
  const isAmbiguous = (name: string) => (caseCounts.get(name.toLowerCase()) ?? 0) > 1;
  const hasAmbiguousSelection = selection.some(({ ref }) => isAmbiguous(ref.name));
  const overLimit = selection.length > MAX_INSTALL_SKILLS;

  return <section className="section install-review repository-picker">
    <header>
      <DialogTitle ref={heading} tabIndex={-1}>Install from {source}</DialogTitle>
      <DialogDescription className="quiet">Choose which skills to install.</DialogDescription>
    </header>
    {failure ? <div className="stack">
      <Notice error title="Could not list repository skills" detail={failure} />
      <Button variant="outline" className="justify-self-start" onClick={() => {
        setFailure("");
        setRetry((value) => value + 1);
      }}>Retry</Button>
    </div> : !skills ? <div aria-busy="true"><LoadingPlaceholder label="Listing repository skills" /></div>
      : skills.length === 0 ? <EmptyState title="No installable skills found" />
      : <div className="repository-picker-content">
        <div className="controls">
          <Button size="sm" variant="outline" disabled={selection.length === skills.length}
            onClick={() => onSelection(skills)}>Select all</Button>
          <Button size="sm" variant="ghost" disabled={!selection.length} onClick={() => onSelection([])}>Clear selection</Button>
        </div>
        <ul className="rows repository-picker-list" aria-label="Repository skills">
          {skills.map((skill) => <li key={skill.ref.name}>
            <label className="repository-picker-option">
              <Checkbox.Root className="install-checkbox" aria-label={skill.ref.name} checked={names.has(skill.ref.name)}
                onCheckedChange={(checked) => onSelection(checked ? [...selection, skill] : selection.filter(({ ref }) => ref.name !== skill.ref.name))}>
                <Checkbox.Indicator><Check aria-hidden="true" /></Checkbox.Indicator>
              </Checkbox.Root>
              <span>
                <strong>{skill.title ?? skill.ref.name}</strong>
                {isAmbiguous(skill.ref.name) && <small className="quiet">Ambiguous name</small>}
                {skill.summary && <small className="quiet">{skill.summary}</small>}
              </span>
            </label>
          </li>)}
        </ul>
        {overLimit && <p className="quiet">Select up to {MAX_INSTALL_SKILLS} skills per install.</p>}
        {duplicateNames && <p className="quiet">Choose one skill per install name.</p>}
        {hasAmbiguousSelection && <p className="quiet">Deselect the skills marked with ambiguous names.</p>}
      </div>}
    <footer className="install-actions">
      <span className="install-cancel quiet" role="status">{skills?.length ? `${selection.length} selected` : ""}</span>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button disabled={!selection.length || duplicateNames || hasAmbiguousSelection || overLimit} onClick={onContinue}>Continue</Button>
    </footer>
  </section>;
}
