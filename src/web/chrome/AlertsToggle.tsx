import { useState } from "react";
import { loadAlerts, newAudioContext, notificationsSupported, playTone, saveAlerts, type AlertSettings } from "../state/attention";
import { AppPopover } from "../ui/AppPopover";

const permission = (): NotificationPermission | "unsupported" => (notificationsSupported() ? Notification.permission : "unsupported");

/** Top-bar bell: opt into a notification and a tone when Claude needs you while the tab is hidden. */
export function AlertsToggle() {
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<AlertSettings>(loadAlerts);
  const [perm, setPerm] = useState(permission);
  // The browser's permission prompt takes focus from the page: the popover must not close under it.
  const [asking, setAsking] = useState(false);

  const update = (next: AlertSettings) => {
    setAlerts(next);
    saveAlerts(next);
  };

  // Permission is asked here, on the user's click, never on load.
  const toggleNotify = async (on: boolean) => {
    if (!on || !notificationsSupported()) return update({ ...alerts, notify: false });
    let p = Notification.permission;
    if (p === "default") {
      setAsking(true);
      try {
        p = await Notification.requestPermission();
      } catch {
        p = Notification.permission;
      } finally {
        setAsking(false);
      }
    }
    setPerm(p);
    update({ ...loadAlerts(), notify: p === "granted" });
  };

  const toggleSound = (on: boolean) => {
    update({ ...alerts, sound: on });
    if (!on) return;
    // A sample, so the user knows what to listen for.
    const ctx = newAudioContext();
    if (ctx) {
      playTone(ctx);
      setTimeout(() => void ctx.close?.()?.catch?.(() => {}), 1000);
    }
  };

  const on = alerts.notify || alerts.sound;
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
          if (next) setPerm(permission());
          setOpen(next);
        }}
        trigger={on ? "🔔" : "🔕"}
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
