import type { ScreenState } from "../../shared/frame-protocol";
import type { DraftStore, ScreenDraft } from "../../shared/frame-session";

export type { ScreenDraft };

/** The draft under `key` in this tab's session storage, as the frame session keeps it. */
export const screenDraftStore = (key: string): DraftStore => ({ load: () => loadScreenDraft(key), save: (d) => saveScreenDraft(key, d) });

const PREFIX = "vc.screen-draft.";

/** Per session and screen file: file names are never reused within a session. */
export const screenDraftKey = (threadId: string, file: string) => `${PREFIX}${threadId}:${file}`;

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/**
 * The saved draft, or null when there is none or it is junk. The state's required parts are
 * filled in when missing (an older or hand-edited entry), so the pane can read them without a check.
 */
export function loadScreenDraft(key: string): ScreenDraft | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) ?? "null") as { state?: unknown; note?: unknown } | null;
    if (!isObj(v) || !isObj(v.state)) return null;
    const s = v.state;
    const comments = Array.isArray(s.comments) ? s.comments.filter((c): c is ScreenState["comments"][number] => isObj(c) && typeof c.selector === "string" && typeof c.note === "string") : [];
    const state = {
      ...s,
      choices: Array.isArray(s.choices) ? s.choices.filter((c): c is string => typeof c === "string") : [],
      fields: isObj(s.fields) ? s.fields : {},
      ranks: isObj(s.ranks) ? s.ranks : {},
      sliders: isObj(s.sliders) ? s.sliders : {},
      comments,
    } as ScreenState;
    return { state, note: typeof v.note === "string" ? v.note : "" };
  } catch {
    return null;
  }
}

export function saveScreenDraft(key: string, draft: ScreenDraft): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // storage full or blocked: the picks just don't survive a reload
  }
}

export function clearScreenDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // nothing to clear
  }
}
