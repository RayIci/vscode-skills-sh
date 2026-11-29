import { ArrowLeft } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";

export function BackButton({ children, className, ...props }: Omit<ComponentProps<typeof Button>, "variant" | "size">) {
  return <Button type="button" {...props} variant="ghost" className={cn("view-back", className)}>
    <ArrowLeft data-icon="inline-start" aria-hidden="true" />{children}
  </Button>;
}
