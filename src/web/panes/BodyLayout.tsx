import type { ReactNode } from "react";
import type { PhoneTab } from "../chrome/PhoneBar";
import { RailSplit, type useRailSplit } from "./Splitter";

/**
 * The body below the bar. On the desktop the chat rail sits beside the pane with a divider. Below 768px the
 * selected tab's view fills the body; the other one stays mounted, hidden, so the chat scroll, the composer
 * draft and the screen's picks survive a tab switch and a resize across 768px.
 */
export function BodyLayout(props: {
  phone: boolean;
  tab: PhoneTab;
  split: ReturnType<typeof useRailSplit>;
  maximized: boolean;
  /** No clicks, focus or keys reach the body while Claude Code starts. */
  inert?: boolean;
  rail: ReactNode;
  /** The 44 px strip left of the drawer (desktop only). */
  strip?: ReactNode;
  /** A bar across the top of the stage: the connection lost. */
  banner?: ReactNode;
  /** Claude's last reply, floating over the stage while the drawer is closed. */
  latest?: ReactNode;
  children: ReactNode;
}) {
  const className = ["body", props.phone && "phone", props.maximized && !props.phone && "max"].filter(Boolean).join(" ");
  return (
    <div className={className} inert={props.inert}>
      {!props.phone && props.strip}
      {!props.phone && props.latest}
      <RailSplit split={props.split} rail={props.rail} railHidden={props.phone && props.tab !== "chat"} paneHidden={props.phone && props.tab !== "screen"}>
        {!props.phone && props.banner}
        {props.children}
      </RailSplit>
    </div>
  );
}
