import { useHotkey } from "@tanstack/react-hotkeys";
import type { Card } from "../../shared/protocol";
import { Kbd, OverlayScope } from "./Hotkeys";

type BackToCliProps = { cards: Card[]; screenFile: string | null; onStay: () => void; onGo: () => void };

/** Its own exclusive hotkey scope: while it is open, Esc stays, Mod+Enter goes and the page's shortcuts wait. */
export function BackToCliDialog(props: BackToCliProps) {
  return (
    <OverlayScope scope="back-to-cli">
      <BackToCliBody {...props} />
    </OverlayScope>
  );
}

function BackToCliBody(props: BackToCliProps) {
  useHotkey("Escape", props.onStay);
  useHotkey("Mod+Enter", props.onGo);
  const waiting = props.cards.filter((c) => c.kind !== "trust").length;
  return (
    <div className="shade" role="dialog" aria-modal="true">
      <div className="dialog">
        <h4>Stop here and continue in the terminal?</h4>
        <ul>
          {waiting > 0 && (
            <li>
              {waiting} {waiting === 1 ? "approval" : "approvals"} waiting → <b>denied</b>
            </li>
          )}
          {props.screenFile && (
            <li>
              Screen <i>{props.screenFile}</i> waiting → <b>cancelled</b> (your picks so far are saved)
            </li>
          )}
          {waiting === 0 && !props.screenFile && <li>Nothing is waiting on you.</li>}
        </ul>
        <div className="row">
          <button className="btn-ghost" onClick={props.onStay} autoFocus>
            Stay
            <Kbd hotkey="Escape" />
          </button>
          <button className="btn-blue" onClick={props.onGo}>
            Stop and hand over
            <Kbd hotkey="Mod+Enter" />
          </button>
        </div>
      </div>
    </div>
  );
}
