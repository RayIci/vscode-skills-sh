import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className, inline, ...props }: ComponentProps<"div"> & { inline?: boolean }) {
  const Element = inline ? "span" : "div";
  return <Element data-slot="skeleton" className={cn("rounded-md", className)} {...props} />;
}
