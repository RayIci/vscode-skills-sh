import { Skeleton } from "./ui/skeleton";

type Kind = "rows" | "catalog" | "summary" | "table" | "tree" | "document" | "form";

export function LoadingPlaceholder({ label, kind = "rows", rows = 4 }: {
  label?: string;
  kind?: Kind;
  rows?: number;
}) {
  return <div className="loading-placeholder" data-placeholder={kind} role={label ? "status" : undefined}>
    {label && <span className="sr-only">{label}</span>}
    <div className="loading-layout" aria-hidden="true">
      {kind === "summary" ? <>
        <Skeleton className="loading-summary-title" />
        <Skeleton className="loading-secondary" />
        <div className="loading-summary-copy">
          <Skeleton /><Skeleton />
        </div>
        <div className="loading-summary-metrics">
          <Skeleton /><Skeleton />
        </div>
        <div className="skill-actions summary-actions"><Skeleton className="loading-summary-action" /></div>
      </> : <>
        {kind === "table" && <div className="loading-line loading-table-heading">
          {Array.from({ length: 7 }, (_, column) => <Skeleton key={column} className="loading-cell" />)}
        </div>}
        {Array.from({ length: rows }, (_, index) =>
          <div className="loading-line" key={index}>
            <Skeleton className="loading-main" />
            {kind === "table" && Array.from({ length: 6 }, (_, column) => <Skeleton key={column} className="loading-cell" />)}
            {(kind === "rows" || kind === "catalog" || kind === "form") && <Skeleton className="loading-secondary" />}
            {(kind === "rows" || kind === "catalog") && <Skeleton className="loading-value" />}
            {kind === "catalog" && <Skeleton className="loading-stars" />}
          </div>)}
      </>}
    </div>
  </div>;
}
