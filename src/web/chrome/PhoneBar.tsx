import { OverflowMenu, type OverflowProps } from "./OverflowMenu";

export type PhoneTab = "chat" | "screen";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The bar below 768px: Chat and Screen tabs in place of the split, the context % and a ⋯ menu that holds
 * the rest of the desktop bar. Tabs and the % show only while the session is up (`full`).
 */
export function PhoneBar(
  props: OverflowProps & {
    tab: PhoneTab;
    onTab: (tab: PhoneTab) => void;
    /** The screen in view among all shown, for the tab's `03/07`; absent while previewing or before the first. */
    screenAt?: { index: number; total: number };
    /** Context used, in %; null before it is measured. */
    contextPercent?: number | null;
    connected: boolean;
    unreachable?: boolean;
    stopped: boolean;
  },
) {
  const { tab, onTab, screenAt, contextPercent, connected, unreachable, stopped, ...menu } = props;
  return (
    <div className="bar phone-bar">
      {props.full && (
        <span className="bar-tabs" role="tablist" aria-label="View">
          <button role="tab" aria-selected={tab === "chat"} className={tab === "chat" ? "on" : undefined} onClick={() => onTab("chat")}>
            Chat
          </button>
          <button role="tab" aria-selected={tab === "screen"} className={tab === "screen" ? "on" : undefined} onClick={() => onTab("screen")}>
            Screen
            {screenAt && (
              <>
                <span className="bar-tab-ix" aria-hidden="true">
                  {pad(screenAt.index)}/{pad(screenAt.total)}
                </span>
                <span className="visually-hidden">
                  , {screenAt.index} of {screenAt.total}
                </span>
              </>
            )}
          </button>
        </span>
      )}
      {!connected && !stopped && <span className="conn">{unreachable ? "Can't reach vc. Run vc again and open the link it prints." : "Reconnecting…"}</span>}
      <span className="spacer" />
      {props.full && contextPercent != null && (
        <span className="meter-btn bar-usage" title="Context used">
          {contextPercent}%
        </span>
      )}
      <OverflowMenu {...menu} />
    </div>
  );
}
