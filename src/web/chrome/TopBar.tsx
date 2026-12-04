import type { ReactNode } from "react";
import { useAppHotkeys, useFormatForDisplay } from "@tanstack/react-hotkeys";
import type { AuthState, UsageInfo } from "../../shared/protocol";
import { Kbd } from "./Hotkeys";
import { UsageMeter } from "./UsageMeter";

export function TopBar(props: {
  context: string;
  auth: AuthState;
  stopped: boolean;
  handedOver: boolean;
  connected: boolean;
  unreachable?: boolean;
  backPressed: boolean;
  onBack: () => void;
  onShortcuts?: () => void;
  onHistory?: () => void;
  /** Downloads the session as one HTML file; absent before a session exists. */
  onExport?: () => void;
  /** Tooltip after an export: where it was saved, or why it failed. */
  exportNote?: string;
  exporting?: boolean;
  usage?: UsageInfo;
  /** The alerts bell, mounted by the app. */
  alerts?: ReactNode;
  /** The build contract chip, when there is a contract. */
  contract?: ReactNode;
  /** Model, effort and mode menu. */
  sessionMenu?: ReactNode;
}) {
  const hotkeys = useAppHotkeys();
  const format = useFormatForDisplay();
  const shortcutsKey = hotkeys["app.shortcuts"].hotkey;
  const badge = props.stopped ? (
    <span className="badge badge-off">Stopped</span>
  ) : props.auth === "subscription" ? (
    <span className="badge badge-ok">Subscription</span>
  ) : props.auth === "failed" ? (
    <span className="badge badge-bad">Not subscription</span>
  ) : (
    <span className="badge badge-off">Starting…</span>
  );
  return (
    <div className="bar">
      <span className="bar-title">Visual Companion</span>
      <span className="bar-context" title={props.context}>{props.context}</span>
      {badge}
      {!props.handedOver && props.contract}
      {!props.connected && !props.stopped && (
        <span className="conn">
          {props.unreachable ? "Can't reach vc. If it stopped, run vc again and open the link it prints." : "Reconnecting…"}
        </span>
      )}
      <span className="spacer" />
      {!props.handedOver && props.sessionMenu}
      {props.usage && !props.handedOver && <UsageMeter usage={props.usage} />}
      {!props.handedOver && props.alerts}
      {props.onExport && (
        <button
          className="btn-ghost"
          onClick={props.onExport}
          disabled={props.exporting}
          title={props.exportNote ?? "Save every screen, your picks, comments, scores and contracts as one HTML file to share"}
        >
          {props.exporting ? "⇩ Exporting…" : "⇩ Export"}
        </button>
      )}
      {props.onHistory && !props.handedOver && (
        <button className="btn-ghost" onClick={props.onHistory} title="Past sessions in every project">
          ☰ History
        </button>
      )}
      {props.onShortcuts && (
        <button
          className="btn-ghost btn-shortcuts"
          onClick={props.onShortcuts}
          aria-label="Keyboard shortcuts"
          title={shortcutsKey ? `Keyboard shortcuts (${format(shortcutsKey)})` : "Keyboard shortcuts"}
        >
          {/* The key is the icon; with no key bound, the keyboard sign stands in. */}
          {shortcutsKey ? <Kbd hotkey={shortcutsKey} /> : "⌨"}
        </button>
      )}
      {!props.handedOver && (
        <button className={props.backPressed ? "btn-ghost pressed" : "btn-ghost"} onClick={props.onBack} disabled={props.stopped}>
          ⟲ Back to CLI
          <Kbd hotkey={hotkeys["app.back"]} />
        </button>
      )}
    </div>
  );
}
