import { earlierVersion, versionOf } from "../../shared/screen-versions.js";
import { GENERATED_SCREEN } from "./contract.js";

/** A `results.jsonl` line that lets the user's mixed pick go unbuilt as a combined screen (the waiver card). */
export const MIX_WAIVED = "mix-waived";

export type PendingMix = { screen: string; mix: Record<string, string> };

type Line = Record<string, unknown>;

const isMix = (v: unknown): v is Record<string, string> => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0;

/**
 * The latest mixed pick the user has not seen combined yet, or null.
 *
 * A pick with a non-empty `mix` ("B, with C's header") is pending for its screen. It clears when the user
 * sends a later version of that screen (`-vN`, or `replaces`) as a plain pick: no `mix`, no defer or
 * delegate verdict. A `mix-waived` line for the screen clears it too, and so does a pick sent with
 * `mixSeen` (the user looked at it combined in the screen): that one is never pending. Re-sending the
 * same file, another screen, or vc's own contract and compare screens leave it pending.
 */
export function pendingMix(lines: Line[]): PendingMix | null {
  const pending = new Map<string, Record<string, string>>();
  /** Per screen, the earlier screen it is a new version of. */
  const parent = new Map<string, string>();
  const seen: string[] = [];
  const descends = (screen: string, from: string) => {
    for (let at = parent.get(screen), hops = 0; at !== undefined && hops <= seen.length; at = parent.get(at), hops++) if (at === from) return true;
    return false;
  };
  for (const l of lines) {
    if ("type" in l) {
      if (l.type === MIX_WAIVED && typeof l.screen === "string") pending.delete(l.screen);
      continue;
    }
    const screen = l.screen;
    if (typeof screen !== "string" || GENERATED_SCREEN.test(screen)) continue;
    if (!parent.has(screen) && !seen.includes(screen)) {
      const earlier = earlierVersion(seen, screen, typeof l.replaces === "string" ? l.replaces : null);
      if (earlier) parent.set(screen, earlier);
      seen.push(screen);
    }
    const undecided = l.verdict === "defer" || l.verdict === "delegate";
    if (isMix(l.mix) && l.mixSeen === true && !undecided) {
      // Seen combined in the screen: nothing to show first, here or on the versions before it.
      pending.delete(screen);
      for (const from of [...pending.keys()]) if (descends(screen, from)) pending.delete(from);
    } else if (isMix(l.mix)) {
      // Newest last, so the answer is the latest mix still open.
      pending.delete(screen);
      pending.set(screen, l.mix);
    } else if (!undecided) {
      for (const from of [...pending.keys()]) if (from !== screen && descends(screen, from)) pending.delete(from);
    }
  }
  const last = [...pending].pop();
  return last ? { screen: last[0], mix: last[1] } : null;
}

/** `layout.html` → `layout-v2.html`, `layout-v2.html` → `layout-v3.html`. */
function nextVersion(file: string): string {
  const { stem, version } = versionOf(file);
  return `${stem}-v${version + 1}.html`;
}

/** The deny reason the agent reads when it edits project files before the combined screen. */
export function mixGateReason(p: PendingMix): string {
  const parts = Object.entries(p.mix)
    .map(([part, choice]) => `${part} from \`${choice}\``)
    .join(", ");
  return [
    `The user mixed parts on ${p.screen} (${parts}) and has not seen that combination yet.`,
    `Show the combined version first as a new version of that screen (\`${nextVersion(p.screen)}\`, or pass \`replaces: "${p.screen}"\`), and build once the user sends it.`,
    "If the user wants to build without it, call `mcp__vc__skip_combined_mockup` with the screen and why; the user answers on a card.",
  ].join(" ");
}
