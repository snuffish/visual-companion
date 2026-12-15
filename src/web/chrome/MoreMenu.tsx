import { useRef, useState } from "react";
import { useAppHotkeys } from "@tanstack/react-hotkeys";
import type { ClientMsg, SessionSettings } from "../../shared/protocol";
import { useAlerts } from "../state/useAlerts";
import { AppPopover } from "../ui/AppPopover";
import { Kbd } from "./Hotkeys";
import { SessionSettingsForm } from "./SessionMenu";

/**
 * The ⋯ menu of the rail strip and the drawer header: model, effort and mode, Alerts, Export, History and
 * the shortcuts list. It is what the desktop top bar held, in one popover over the stage.
 */
export function MoreMenu(props: {
  className: string;
  settings?: SessionSettings | null;
  currentModel: string | null;
  disabled: boolean;
  send: (m: ClientMsg) => void;
  onExport?: () => void;
  exporting?: boolean;
  exportNote?: string;
  onHistory?: () => void;
  onShortcuts: () => void;
  align?: "start" | "center" | "end";
}) {
  const [open, setOpen] = useState(false);
  const alerts = useAlerts();
  const hotkeys = useAppHotkeys();
  const anchor = useRef<HTMLSpanElement>(null);
  // The item's button goes away with the popover: focus the trigger first, so a dialog the item opens
  // (History, the shortcuts) returns focus there when it closes.
  const run = (action: (() => void) | undefined) => () => {
    setOpen(false);
    anchor.current?.querySelector("button")?.focus();
    action?.();
  };
  return (
    <span ref={anchor} className="more-anchor">
    <AppPopover
      label="More"
      popupLabel="Session menu"
      triggerClassName={props.className}
      className="meter-pop more-pop"
      align={props.align ?? "start"}
      sticky={alerts.asking}
      open={open}
      onOpenChange={(next) => {
        if (next) alerts.refresh();
        setOpen(next);
      }}
      trigger="⋯"
    >
      {props.settings && <SessionSettingsForm settings={props.settings} currentModel={props.currentModel} disabled={props.disabled} send={props.send} />}
      <label className="alerts-row">
        <input type="checkbox" checked={alerts.on} onChange={(e) => void alerts.toggleAll(e.target.checked)} />
        Alerts
      </label>
      {props.onExport && (
        <button className="btn-ghost more-action" onClick={run(props.onExport)} disabled={props.exporting} title={props.exportNote ?? "Save every screen, your picks, comments, scores and contracts as one HTML file to share"}>
          {props.exporting ? "⇩ Exporting…" : "⇩ Export"}
        </button>
      )}
      {props.onHistory && (
        <button className="btn-ghost more-action" onClick={run(props.onHistory)} title="Past sessions in every project">
          ☰ History
        </button>
      )}
      <button className="btn-ghost more-action" onClick={run(props.onShortcuts)}>
        Keyboard shortcuts
        <Kbd hotkey={hotkeys["app.shortcuts"]} />
      </button>
    </AppPopover>
    </span>
  );
}
