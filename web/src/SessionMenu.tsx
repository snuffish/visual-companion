import { useEffect, useRef, useState } from "react";
import { PERMISSION_MODES, type ClientMsg, type EffortLevel, type SessionSettings } from "../../server/protocol";

const MODE_NAMES: Record<string, string> = {
  default: "Default: ask before tools",
  acceptEdits: "Accept edits",
  plan: "Plan only",
  auto: "Auto",
};

/** What a mode changes about the approval cards the user sees. */
const MODE_NOTES: Record<string, string> = {
  acceptEdits: "File edits run without an approval card. Other tools still ask.",
  auto: "A classifier approves most tools without a card. Only risky ones still ask.",
  plan: "Claude plans and does not change files.",
};

/**
 * Top-bar session menu: model, effort and permission mode, popover cloned from UsageMeter.
 * The selects show the values the server reports in effect, so a refused change snaps back.
 */
export function SessionMenu({ settings, currentModel, disabled, send }: { settings: SessionSettings; currentModel: string | null; disabled: boolean; send: (m: ClientMsg) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const models = settings.models;
  const row = settings.model !== null ? models.find((m) => m.value === settings.model) : models.find((m) => m.value === "default");
  const modelName = row?.displayName ?? settings.model ?? "Default model";
  const efforts: EffortLevel[] = row ? row.efforts : [...new Set(models.flatMap((m) => m.efforts))];
  const mode = settings.mode ?? "default";
  const note = MODE_NOTES[mode];

  return (
    <div className="meter session-menu" ref={root}>
      <button className="meter-btn" aria-expanded={open} aria-label="Model, effort and mode" onClick={() => setOpen((o) => !o)}>
        <span className="meter-item">{modelName}</span>
        <span className="meter-item dim">{settings.effort ?? "effort default"}</span>
        <span className={mode === "acceptEdits" || mode === "auto" ? "meter-item warn" : "meter-item dim"}>{MODE_NAMES[mode]?.split(":")[0] ?? mode}</span>
      </button>
      {open && (
        <div className="meter-pop" role="dialog" aria-label="Session settings">
          <label className="menu-row">
            <span>Model</span>
            <select disabled={disabled} value={settings.model ?? ""} onChange={(e) => send({ type: "set-model", model: e.target.value || null })}>
              <option value="">Default{currentModel ? ` (${currentModel})` : ""}</option>
              {models
                .filter((m) => m.value !== "default")
                .map((m) => (
                  <option key={m.value} value={m.value} title={m.description}>
                    {m.displayName}
                  </option>
                ))}
              {settings.model !== null && !models.some((m) => m.value === settings.model) && <option value={settings.model}>{settings.model}</option>}
            </select>
          </label>
          <label className="menu-row">
            <span>Effort</span>
            <select disabled={disabled || efforts.length === 0} value={settings.effort ?? ""} onChange={(e) => send({ type: "set-effort", effort: e.target.value || null })}>
              <option value="">Default</option>
              {efforts.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
              {settings.effort !== null && !efforts.includes(settings.effort) && <option value={settings.effort}>{settings.effort} (not for this model)</option>}
            </select>
          </label>
          <label className="menu-row">
            <span>Mode</span>
            <select disabled={disabled} value={mode} onChange={(e) => send({ type: "set-mode", mode: e.target.value })}>
              {PERMISSION_MODES.map((m) => (
                <option key={m} value={m}>
                  {MODE_NAMES[m]}
                </option>
              ))}
              {!(PERMISSION_MODES as readonly string[]).includes(mode) && <option value={mode}>{mode}</option>}
            </select>
          </label>
          {note && <div className={mode === "plan" ? "meter-note" : "meter-note menu-warn"}>{note}</div>}
          <div className="meter-note">Changes apply from Claude's next response and carry over to a rewind, a fork or a new session.</div>
        </div>
      )}
    </div>
  );
}
