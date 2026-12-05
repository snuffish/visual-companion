import { useState } from "react";
import type { TokenInfo } from "../../shared/frame-protocol";
import { AppPopover } from "../ui/AppPopover";

/** Font stacks the panel offers besides the screen's own: the frame loads no web fonts. */
export const FONT_STACKS = ["system-ui, sans-serif", "Georgia, serif", "ui-monospace, monospace", "'Helvetica Neue', Arial, sans-serif"];
const UNITS = ["px", "rem", "em", "%"];

/** `#abc` → `#aabbcc`; null when the value is no hex colour a colour input can show. */
export function hexColor(v: string): string | null {
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return null;
}

/** `12px` → [12, "px"]; null when the value is not one number with an optional unit. */
export function splitLength(v: string): [number, string] | null {
  const m = /^\s*(-?\d*\.?\d+)\s*([a-z%]*)\s*$/i.exec(v);
  return m ? [Number(m[1]), m[2]!.toLowerCase()] : null;
}

function TokenInput({ t, onSet }: { t: TokenInfo; onSet: (value: string | null) => void }) {
  const label = `${t.name} value`;
  if (t.kind === "color") {
    const hex = hexColor(t.value);
    if (hex) return <input type="color" aria-label={label} value={hex} onChange={(e) => onSet(e.target.value)} />;
  }
  if (t.kind === "length") {
    const parts = splitLength(t.value);
    if (parts) {
      const [n, unit] = parts;
      const units = UNITS.includes(unit) || !unit ? UNITS : [unit, ...UNITS];
      return (
        <span className="token-length">
          <input type="number" aria-label={label} value={n} step={unit === "px" || !unit ? 1 : 0.125} onChange={(e) => e.target.value !== "" && onSet(`${e.target.value}${unit}`)} />
          <select aria-label={`${t.name} unit`} value={unit || "px"} onChange={(e) => onSet(`${n}${e.target.value}`)}>
            {units.map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </span>
      );
    }
  }
  if (t.kind === "font") {
    const stacks = [...new Set([t.initial, ...FONT_STACKS, t.value])];
    return (
      <select aria-label={label} value={t.value} onChange={(e) => onSet(e.target.value)}>
        {stacks.map((f) => (
          <option key={f} value={f}>
            {f === t.initial ? `${f} (screen)` : f}
          </option>
        ))}
      </select>
    );
  }
  return <input type="text" aria-label={label} defaultValue={t.value} key={t.value} maxLength={200} onBlur={(e) => e.target.value.trim() && onSet(e.target.value.trim())} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />;
}

/**
 * The screen's design tokens: the "Tokens" button in the pane's view bar and the popover it opens.
 * Change one and the frame restyles live; the result carries the ones changed. `onSet(name, null)` puts
 * a token back to the screen's value. Escape, a click elsewhere or focus leaving closes it.
 */
export function TokensPanel({ tokens, onSet }: { tokens: TokenInfo[]; onSet: (name: string, value: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const changed = tokens.filter((t) => t.value !== t.initial);
  return (
    <AppPopover
      label={changed.length ? `Tokens, ${changed.length} changed` : "Tokens"}
      popupLabel="Design tokens"
      triggerClassName={open ? "mode-on" : "mode-off"}
      className="tokens-pop"
      open={open}
      onOpenChange={setOpen}
      trigger={<>◆ Tokens{changed.length ? ` · ${changed.length}` : ""}</>}
    >
      <div className="tokens-h">
        <b>Tokens</b>
        <span className="tokens-note">{changed.length ? `${changed.length} changed · Claude gets the new values` : "Change a value; the screen follows"}</span>
        {changed.length > 0 && (
          <button className="mode-off" onClick={() => changed.forEach((t) => onSet(t.name, null))}>
            Reset all
          </button>
        )}
        <button className="mode-off" aria-label="Close tokens" onClick={() => setOpen(false)}>
          ×
        </button>
      </div>
      <div className="tokens-list">
        {tokens.map((t) => (
          <div key={t.name} className={t.value !== t.initial ? "token changed" : "token"}>
            <code className="token-name" title={t.initial !== t.value ? `Screen: ${t.initial}` : undefined}>
              {t.name}
            </code>
            <TokenInput t={t} onSet={(v) => onSet(t.name, v)} />
            <code className="token-value">{t.value}</code>
            {t.value !== t.initial && (
              <button className="mode-off" title={`Back to ${t.initial}`} onClick={() => onSet(t.name, null)}>
                ↺
              </button>
            )}
          </div>
        ))}
      </div>
    </AppPopover>
  );
}
