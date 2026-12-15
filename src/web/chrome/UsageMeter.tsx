import type { RateLimit, UsageInfo } from "../../shared/protocol";
import { AppPopover } from "../ui/AppPopover";

const WINDOW_NAMES: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "Weekly limit",
  seven_day_opus: "Weekly Opus limit",
  seven_day_sonnet: "Weekly Sonnet limit",
  seven_day_overage_included: "Weekly limit",
  overage: "Extra usage",
};

export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

const level = (pct: number) => (pct >= 85 ? "bad" : pct >= 60 ? "warn" : "ok");

function resetText(at: number | null): string {
  if (!at) return "";
  const ms = (at < 1e12 ? at * 1000 : at) - Date.now();
  if (ms <= 0) return "resets now";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.round((ms % 3_600_000) / 60_000);
  return h >= 24 ? `resets in ${Math.round(h / 24)}d` : h ? `resets in ${h}h ${m}m` : `resets in ${m}m`;
}

function Bar({ pct }: { pct: number }) {
  return (
    <span className={`meter-bar ${level(pct)}`}>
      <span style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </span>
  );
}

/** The limit that matters most right now: the fullest window. */
export const tightest = (limits: RateLimit[]) =>
  limits.filter((r) => r.utilization !== null).sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0))[0];

/** Context, the tightest limit and the cost in one line, `38% · 5h 22% · $1.84`, for the phone's ⋯ menu. */
export function usageLine(usage: UsageInfo): string {
  const limit = tightest(usage.rateLimits);
  return [
    usage.context ? `${usage.context.percent}%` : "–",
    limit ? `${limit.window === "five_hour" ? "5h" : "limit"} ${limit.utilization}%` : null,
    usage.turns > 0 ? `$${usage.costUsd.toFixed(2)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Top-bar meter: context fill, the tightest plan limit and the cost estimate; click for details. */
export function UsageMeter({ usage }: { usage: UsageInfo }) {
  const ctx = usage.context;
  const limit = tightest(usage.rateLimits);
  const t = usage.tokens;
  return (
    <div className="meter">
      <AppPopover
        label="Usage and context"
        popupLabel="Usage details"
        triggerClassName="meter-btn"
        className="meter-pop"
        trigger={
          <>
            <span className="meter-item">
              Context {ctx ? `${ctx.percent}%` : "–"}
              {ctx && <Bar pct={ctx.percent} />}
            </span>
            {limit && (
              <span className="meter-item">
                {limit.window === "five_hour" ? "5h" : "Limit"} {limit.utilization}%
                <Bar pct={limit.utilization ?? 0} />
              </span>
            )}
            {usage.turns > 0 && <span className="meter-item dim">≈${usage.costUsd.toFixed(2)}</span>}
          </>
        }
      >
        <div className="meter-row head">{usage.model ?? "Model not known yet"}</div>
        <div className="meter-row">
          <span>Context</span>
          <span>{ctx ? `${compact(ctx.tokens)} / ${compact(ctx.max)} tokens · ${ctx.percent}%` : "not measured yet"}</span>
        </div>
        {ctx && <Bar pct={ctx.percent} />}
        {usage.rateLimits.map((r) => (
          <div key={r.window}>
            <div className="meter-row">
              <span>{WINDOW_NAMES[r.window] ?? r.window}</span>
              <span>
                {r.utilization === null ? r.status.replace("_", " ") : `${r.utilization}%`} {resetText(r.resetsAt) && `· ${resetText(r.resetsAt)}`}
              </span>
            </div>
            {r.utilization !== null && <Bar pct={r.utilization} />}
          </div>
        ))}
        <div className="meter-row">
          <span>Turns</span>
          <span>
            {usage.turns}
            {usage.lastTurnMs !== null && ` · last took ${(usage.lastTurnMs / 1000).toFixed(1)}s`}
          </span>
        </div>
        <div className="meter-row">
          <span>Tokens</span>
          <span>
            {compact(t.input)} in · {compact(t.output)} out · {compact(t.cacheRead)} cache read · {compact(t.cacheWrite)} cache write
          </span>
        </div>
        <div className="meter-row">
          <span>Cost estimate</span>
          <span>${usage.costUsd.toFixed(2)}</span>
        </div>
        <div className="meter-note">
          The cost is what this session would cost at API prices. Your subscription is not billed per token. Plan limits update when Claude Code reports them.
        </div>
      </AppPopover>
    </div>
  );
}
