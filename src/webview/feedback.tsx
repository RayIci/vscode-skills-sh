import { Alert, AlertDescription, AlertTitle } from "./components/ui/alert";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./components/ui/empty";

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
