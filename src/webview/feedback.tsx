import { Star } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "./components/ui/alert";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./components/ui/empty";
import { Skeleton } from "./components/ui/skeleton";

export function Notice({ title, detail, error = false }: { title: string; detail?: string; error?: boolean }) {
  return <Alert variant={error ? "destructive" : "default"} role={error ? "alert" : "status"}>
    <AlertTitle>{title}</AlertTitle>
    {detail && <AlertDescription>{detail}</AlertDescription>}
  </Alert>;
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return <Empty><EmptyHeader><EmptyTitle>{title}</EmptyTitle>
    {detail && <EmptyDescription>{detail}</EmptyDescription>}
  </EmptyHeader></Empty>;
}

export const messageFor = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";

export function countLabel(count: number | null | undefined, suffix: string) {
  return count == null ? `${suffix} unavailable` :
    `${new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(count)} ${suffix}`;
}

export function GitHubStars({ label = "GitHub stars" }: { label?: string }) {
  return <span className="github-stars"><Star size={14} aria-hidden="true" /><span>{label}</span></span>;
}

export function GitHubStarCount({ value }: { value: number | null | undefined }) {
  if (value === undefined) return <span className="metric github-stars relative">
    <Star size={14} aria-hidden="true" /><Skeleton inline className="metric-skeleton" aria-hidden="true" />
    <span className="sr-only">Loading GitHub stars</span>
  </span>;
  return <span className="metric"><GitHubStars label={countLabel(value, "GitHub stars")} /></span>;
}
