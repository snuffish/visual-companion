import { PERMISSION_MODES, type ClientMsg, type EffortLevel, type SessionSettings } from "../../shared/protocol";
import { AppPopover } from "../ui/AppPopover";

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

/** Model and effort in one line, `Opus 5.5 · high`, for the phone's ⋯ menu. */
export function modelLabel(settings: SessionSettings): string {
  const row = settings.model !== null ? settings.models.find((m) => m.value === settings.model) : settings.models.find((m) => m.value === "default");
  const name = row?.displayName ?? settings.model ?? "Default model";
  return settings.effort ? `${name} · ${settings.effort}` : name;
}

type SessionSettingsProps = { settings: SessionSettings; currentModel: string | null; disabled: boolean; send: (m: ClientMsg) => void };

/** The model, effort and mode selects with their notes: the body of the session popover and of the strip's ⋯ menu. */
export function SessionSettingsForm({ settings, currentModel, disabled, send }: SessionSettingsProps) {
  const models = settings.models;
  const row = settings.model !== null ? models.find((m) => m.value === settings.model) : models.find((m) => m.value === "default");
  const efforts: EffortLevel[] = row ? row.efforts : [...new Set(models.flatMap((m) => m.efforts))];
  const mode = settings.mode ?? "default";
  const note = MODE_NOTES[mode];
  return (
    <>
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
    </>
  );
}

/**
 * Session menu: model, effort and permission mode, in a ui-sdk Popover.
 * The selects show the values the server reports in effect, so a refused change snaps back.
 */
export function SessionMenu(props: SessionSettingsProps) {
  const { settings } = props;
  const models = settings.models;
  const row = settings.model !== null ? models.find((m) => m.value === settings.model) : models.find((m) => m.value === "default");
  const modelName = row?.displayName ?? settings.model ?? "Default model";
  const mode = settings.mode ?? "default";

  return (
    <div className="meter session-menu">
      <AppPopover
        label="Model, effort and mode"
        popupLabel="Session settings"
        triggerClassName="meter-btn"
        className="meter-pop session-pop"
        trigger={
          <>
            <span className="meter-item">{modelName}</span>
            <span className="meter-item dim">{settings.effort ?? "effort default"}</span>
            <span className={mode === "acceptEdits" || mode === "auto" ? "meter-item warn" : "meter-item dim"}>{MODE_NAMES[mode]?.split(":")[0] ?? mode}</span>
          </>
        }
      >
        <SessionSettingsForm {...props} />
      </AppPopover>
    </div>
  );
}
