import type { ReactNode } from "react";
import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { returnLabel, type ReturnTarget } from "../../shared/protocol";
import { Kbd } from "./Hotkeys";
import type { BadgeInfo } from "./TopBar";

/** The status as one symbol: ✓ in order, ◌ while starting, ✗ when stopped or not on a subscription. */
export function statusSymbol(badge: BadgeInfo, stopped: boolean): { glyph: string; tone: "ok" | "wait" | "bad" } {
  if (badge.tone === "ok") return { glyph: "✓", tone: "ok" };
  if (badge.tone === "bad" || stopped) return { glyph: "✗", tone: "bad" };
  return { glyph: "◌", tone: "wait" };
}

/**
 * The 44 px strip left of the chat drawer, always there on the desktop: Chat opens and closes the drawer,
 * then the status, the ⋯ menu and Back to CLI. Text buttons only; the tooltips carry the words.
 */
export function RailStrip(props: {
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  /** Assistant replies that arrived while the drawer was closed. */
  unread: number;
  badge: BadgeInfo;
  stopped: boolean;
  /** `Subscription · Claude Opus 5.5 · ctx 38%`: the status symbol's tooltip. */
  statusTitle: string;
  menu: ReactNode;
  backPressed: boolean;
  backDisabled: boolean;
  returnTo?: ReturnTarget;
  onBack: () => void;
}) {
  const hotkeys = useAppHotkeys();
  const status = statusSymbol(props.badge, props.stopped);
  return (
    <nav className="rail-strip" aria-label="Session">
      <button className="strip-btn strip-chat" aria-expanded={props.drawerOpen} title={props.drawerOpen ? "Close the chat" : "Open the chat"} onClick={props.onToggleDrawer}>
        Chat
        {props.unread > 0 && (
          <span className="strip-unread" aria-label={`${props.unread} unread`}>
            ● {props.unread}
          </span>
        )}
        <Kbd hotkey={hotkeys["layout.maximize"]} />
      </button>
      <span className={`strip-status ${status.tone}`} title={props.statusTitle}>
        <span aria-hidden="true">{status.glyph}</span>
        <span className="visually-hidden">{props.statusTitle}</span>
      </span>
      {props.menu}
      <span className="spacer" />
      <button
        className={props.backPressed ? "strip-btn strip-back pressed" : "strip-btn strip-back"}
        aria-label={`Back to ${returnLabel(props.returnTo)}`}
        title={`Back to ${returnLabel(props.returnTo)}`}
        onClick={props.onBack}
        disabled={props.backDisabled}
      >
        ⟲
        <Kbd hotkey={hotkeys["app.back"]} />
      </button>
    </nav>
  );
}
