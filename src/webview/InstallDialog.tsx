import type { ReactNode } from "react";
import { Dialog, DialogContent } from "./components/ui/dialog";
import "./install-review.css";

export function InstallDialog({ children, busy, size, onClose }: {
  children: ReactNode;
  busy: boolean;
  size?: "compact" | "wide";
  onClose(): void;
}) {
  return <Dialog defaultOpen disablePointerDismissal onOpenChange={(open, event) => {
    if (open) return;
    if (busy) event.cancel();
    else onClose();
  }}>
    <DialogContent busy={busy} data-size={size} finalFocus={false}>{children}</DialogContent>
  </Dialog>;
}
