import { useHotkey } from "@tanstack/react-hotkeys";
import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@ui-sdk/react/alert-dialog";
import type { Card, ReturnTarget } from "../../shared/protocol";
import { Kbd, OverlayScope } from "./Hotkeys";

type BackToCliProps = { cards: Card[]; screenFile: string | null; returnTo?: ReturnTarget; onStay: () => void; onGo: () => void };

/**
 * An alert dialog in its own exclusive hotkey scope: while it is open, Esc stays (the dialog's own
 * Escape), Mod+Enter goes and the page's shortcuts wait. Focus starts on Stay, the safe answer.
 */
export function BackToCliDialog(props: BackToCliProps) {
  return (
    <OverlayScope scope="back-to-cli">
      <BackToCliBody {...props} />
    </OverlayScope>
  );
}

function BackToCliBody(props: BackToCliProps) {
  useHotkey("Mod+Enter", props.onGo);
  const waiting = props.cards.filter((c) => c.kind !== "trust").length;
  return (
    <AlertDialog
      open
      onOpenChange={(next, details) => {
        if (next) return;
        if (details.returnValue === "confirm") props.onGo();
        else props.onStay();
      }}
    >
      <AlertDialogBackdrop className="shade" />
      <AlertDialogContent className="dialog">
        <AlertDialogTitle render={<h4 />}>{props.returnTo === "desktop" ? "Stop here and continue in the Claude app?" : "Stop here and continue in the terminal?"}</AlertDialogTitle>
        <AlertDialogDescription render={<div />}>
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
        </AlertDialogDescription>
        <div className="row">
          <AlertDialogClose className="btn-ghost">
            Stay
            <Kbd hotkey="Escape" />
          </AlertDialogClose>
          <AlertDialogClose className="btn-blue" value="confirm">
            Stop and hand over
            <Kbd hotkey="Mod+Enter" />
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
