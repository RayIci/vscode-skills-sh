import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

const Dialog = DialogPrimitive.Root;
const DialogTitle = DialogPrimitive.Title;
const DialogDescription = DialogPrimitive.Description;

function DialogContent({ children, className, busy, ...props }:
  ComponentProps<typeof DialogPrimitive.Popup> & { busy?: boolean }) {
  return <DialogPrimitive.Portal>
    <DialogPrimitive.Backdrop data-slot="dialog-backdrop" className="fixed inset-0 bg-black/60" />
    <DialogPrimitive.Popup data-slot="dialog-content" {...props} className={cn("install-dialog", className)}>
      <DialogPrimitive.Close render={<Button type="button" variant="ghost" size="icon" className="install-dialog-close" />}
        disabled={busy} aria-label="Close dialog">
        <X aria-hidden="true" />
      </DialogPrimitive.Close>
      {children}
    </DialogPrimitive.Popup>
  </DialogPrimitive.Portal>;
}

export { Dialog, DialogContent, DialogDescription, DialogTitle };
