import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import type { ReactNode } from "react";

export interface AppPopoverProps {
  /** The trigger button's content. */
  trigger: ReactNode;
  /** Names the trigger button, and the popover too unless `popupLabel` is given. */
  label: string;
  popupLabel?: string;
  /** Class names for the trigger button. */
  triggerClassName?: string;
  /** Extra class names on the popup, after `app-pop`. */
  className?: string;
  /** Controlled open state. Leave both `open` and `onOpenChange` off for an uncontrolled popover. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Stays open when focus or the pointer goes elsewhere: only Escape and the trigger close it.
   * For a popover holding unsent work, or one a permission prompt may steal focus from.
   */
  sticky?: boolean;
  align?: "start" | "center" | "end";
  children: ReactNode;
}

/**
 * The app's small anchored panel (usage, alerts, inbox, session settings) on ui-sdk's Popover.
 * Non-modal: it closes on focus-out, window blur and outside press, which `sticky` turns off.
 */
export function AppPopover({ trigger, label, popupLabel, triggerClassName, className, open, onOpenChange, sticky = false, align = "end", children }: AppPopoverProps) {
  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (!next && sticky && (details.reason === "focus-out" || details.reason === "window-blur" || details.reason === "outside-press")) {
          details.cancel();
          return;
        }
        onOpenChange?.(next);
      }}
    >
      <PopoverTrigger className={triggerClassName} aria-label={label}>
        {trigger}
      </PopoverTrigger>
      <PopoverContent className={className ? `app-pop ${className}` : "app-pop"} aria-label={popupLabel ?? label} side="bottom" align={align} sideOffset={5}>
        {children}
      </PopoverContent>
    </Popover>
  );
}
