import type { ReactNode } from "react";
import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { returnLabel, type AuthState, type ReturnTarget, type UsageInfo } from "../../shared/protocol";
import { Kbd, useKeyLabel } from "./Hotkeys";
import { UsageMeter } from "./UsageMeter";

export type BadgeInfo = { text: string; tone: "ok" | "off" | "bad" };

/** The session's status pill: how Claude Code is signed in, or that the session stopped. */
export function badgeOf(stopped: boolean, auth: AuthState): BadgeInfo {
  if (stopped) return { text: "Stopped", tone: "off" };
  if (auth === "subscription") return { text: "Subscription", tone: "ok" };
  if (auth === "failed") return { text: "Not subscription", tone: "bad" };
  return { text: "Starting…", tone: "off" };
}

export function Badge({ text, tone }: BadgeInfo) {
  return <span className={`badge badge-${tone}`}>{text}</span>;
}

export function TopBar(props: {
  context: string;
  auth: AuthState;
  stopped: boolean;
  handedOver: boolean;
  /** The connecting overlay is up: only the status pill and Back to CLI show. */
  starting?: boolean;
  connected: boolean;
  unreachable?: boolean;
  backPressed: boolean;
  /** Where Back hands over; names the button "Back to CLI" or "Back to Claude app". */
  returnTo?: ReturnTarget;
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
  const format = useKeyLabel();
  const shortcutsKey = hotkeys["app.shortcuts"].hotkey;
  // While Claude Code starts, the session's own controls are hidden, not dimmed; they come back when it is ready.
  const full = !props.handedOver && !props.starting;
  const badge = <Badge {...badgeOf(props.stopped, props.auth)} />;
  return (
    <div className="bar">
      <span className="bar-title">Visual Companion</span>
      <span className="bar-context" title={props.context}>{props.context}</span>
      {badge}
      {full && props.contract}
      {!props.connected && !props.stopped && (
        <span className="conn">
          {props.unreachable ? "Can't reach vc. If it stopped, run vc again and open the link it prints." : "Reconnecting…"}
        </span>
      )}
      <span className="spacer" />
      {full && props.sessionMenu}
      {props.usage && full && <UsageMeter usage={props.usage} />}
      {full && props.alerts}
      {props.onExport && !props.starting && (
        <button
          className="btn-ghost"
          onClick={props.onExport}
          disabled={props.exporting}
          title={props.exportNote ?? "Save every screen, your picks, comments, scores and contracts as one HTML file to share"}
        >
          {props.exporting ? "⇩ Exporting…" : "⇩ Export"}
        </button>
      )}
      {props.onHistory && full && (
        <button className="btn-ghost" onClick={props.onHistory} title="Past sessions in every project">
          ☰ History
        </button>
      )}
      {props.onShortcuts && !props.starting && (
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
          ⟲ Back to {returnLabel(props.returnTo)}
          <Kbd hotkey={hotkeys["app.back"]} />
        </button>
      )}
    </div>
  );
}
