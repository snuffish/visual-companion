import type { ReactNode } from "react";
import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { returnLabel, type ReturnTarget, type UsageInfo } from "../../shared/protocol";
import { Kbd } from "./Hotkeys";
import { Badge, type BadgeInfo } from "./TopBar";
import { tightest } from "./UsageMeter";

/**
 * The top of the chat drawer, in two lines: the project folder, the ⋯ menu and Back to CLI; then the status
 * pill, the model, the context and the tightest plan limit in mono.
 */
export function DrawerHeader(props: {
  cwd: string;
  badge: BadgeInfo;
  model?: string | null;
  usage?: UsageInfo;
  menu: ReactNode;
  backPressed: boolean;
  backDisabled: boolean;
  returnTo?: ReturnTarget;
  onBack: () => void;
}) {
  const hotkeys = useAppHotkeys();
  const limit = props.usage ? tightest(props.usage.rateLimits) : undefined;
  const ctx = props.usage?.context;
  return (
    <header className="drawer-header">
      <div className="drawer-line">
        <span className="drawer-cwd" title={props.cwd}>
          {props.cwd}
        </span>
        {props.menu}
        <button className={props.backPressed ? "btn-ghost pressed" : "btn-ghost"} onClick={props.onBack} disabled={props.backDisabled}>
          ⟲ Back to {returnLabel(props.returnTo)}
          <Kbd hotkey={hotkeys["app.back"]} />
        </button>
      </div>
      <div className="drawer-line drawer-status">
        <Badge {...props.badge} />
        {props.model && <span>{props.model}</span>}
        {ctx && <span>ctx {ctx.percent}%</span>}
        {limit && limit.utilization !== null && (
          <span>
            {limit.utilization}% of {limit.window === "five_hour" ? "5h" : "limit"}
          </span>
        )}
      </div>
    </header>
  );
}
