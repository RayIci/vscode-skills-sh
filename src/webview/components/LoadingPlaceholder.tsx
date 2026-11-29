import { Skeleton } from "./ui/skeleton";

type Kind = "rows" | "table" | "tree" | "document" | "form";

export function LoadingPlaceholder({ label, kind = "rows", rows = 4 }: {
  label: string;
  kind?: Kind;
  rows?: number;
}) {
  return <div className="loading-placeholder" data-placeholder={kind} role="status">
    <span className="sr-only">{label}</span>
    <div className="loading-layout" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) =>
        <div className="loading-line" key={index}>
          <Skeleton className="loading-main" />
          {kind === "table" && Array.from({ length: 6 }, (_, column) => <Skeleton key={column} className="loading-cell" />)}
          {(kind === "rows" || kind === "form") && <Skeleton className="loading-secondary" />}
          {kind === "rows" && <Skeleton className="loading-value" />}
        </div>)}
    </div>
  </div>;
}
