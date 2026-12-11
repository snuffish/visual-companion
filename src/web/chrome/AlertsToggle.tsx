import { useState } from "react";
import { useAlerts } from "../state/useAlerts";
import { AppPopover } from "../ui/AppPopover";

/** Top-bar Alerts: opt into a notification and a tone when Claude needs you while the tab is hidden. */
export function AlertsToggle() {
  const [open, setOpen] = useState(false);
  const { alerts, perm, asking, on, refresh, toggleNotify, toggleSound } = useAlerts();
  const notifyNote =
    perm === "unsupported" ? "This browser has no desktop notifications."
    : perm === "denied" ? "Notifications are blocked for this page. Allow them in the browser's site settings."
    : null;

  return (
    <div className="meter alerts">
      <AppPopover
        label="Alerts"
        triggerClassName="btn-ghost"
        className="meter-pop alerts-pop"
        sticky={asking}
        open={open}
        onOpenChange={(next) => {
          if (next) refresh();
          setOpen(next);
        }}
        trigger={
          <>
            Alerts <span className="alerts-state">{on ? "on" : "off"}</span>
          </>
        }
      >
        <div className="meter-row head">Alerts</div>
        <label className="alerts-row">
          <input
            type="checkbox"
            checked={alerts.notify && perm === "granted"}
            disabled={perm === "unsupported" || perm === "denied"}
            onChange={(e) => void toggleNotify(e.target.checked)}
          />
          Desktop notification
        </label>
        {notifyNote && <div className="meter-note">{notifyNote}</div>}
        <label className="alerts-row">
          <input type="checkbox" checked={alerts.sound} onChange={(e) => toggleSound(e.target.checked)} />
          Sound
        </label>
        <div className="meter-note">
          While this tab is hidden, its title counts what needs you: an approval, a question, a screen, a finished turn or an error. These add a
          notification and a tone.
        </div>
      </AppPopover>
    </div>
  );
}
