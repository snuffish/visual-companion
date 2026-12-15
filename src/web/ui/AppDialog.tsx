import { Dialog, DialogBackdrop, DialogContent } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";
import { OverlayScope } from "../chrome/Hotkeys";

export interface AppDialogProps {
  /** The hotkey scope: while the dialog is open, the page's shortcuts wait and only this scope's run. */
  scope: string;
  /** Names the dialog for screen readers. */
  label: string;
  open: boolean;
  /** Called when the dialog wants to close (Escape, an outside press, a Close part). */
  onOpenChange: (open: boolean) => void;
  /**
   * Runs once the dialog has finished closing and returned focus. An owner that unmounts the dialog
   * when it closes waits for this, or focus would not get back to the button that opened it.
   */
  onClosed?: () => void;
  /** False refuses Escape and outside press, like while a shortcut is being recorded. Default true. */
  dismissible?: boolean;
  /** Extra class names on the panel, after `dialog` (`shortcuts`, `code-preview`). */
  className?: string;
  children: ReactNode;
}

/**
 * The app's modal dialog on ui-sdk's Dialog: focus trap, Escape, outside press and focus return come
 * from the library. The hotkey scope wraps it, so the page's shortcuts pause while it is open.
 * It is controlled: the owner decides when it is open. It renders in place, not in a portal, so a parent's
 * descendant selectors (`.msg-images img`) reach its content: scope them to the parent's own children.
 */
export function AppDialog({ scope, label, open, onOpenChange, onClosed, dismissible = true, className, children }: AppDialogProps) {
  return (
    <OverlayScope scope={scope}>
      <Dialog open={open} onOpenChange={(next) => onOpenChange(next)} onOpenChangeComplete={(next) => !next && onClosed?.()} dismissible={dismissible}>
        <DialogBackdrop className="shade" />
        <DialogContent className={className ? `dialog ${className}` : "dialog"} aria-label={label}>
          {children}
        </DialogContent>
      </Dialog>
    </OverlayScope>
  );
}
