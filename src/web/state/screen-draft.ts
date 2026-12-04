import type { ScreenState } from "../../shared/frame-protocol";

/** What the user did on a waiting screen so far, kept so a reload of the tab does not lose it. */
export type ScreenDraft = { state: ScreenState; note: string };

const PREFIX = "vc.screen-draft.";

/** Per session and screen file: file names are never reused within a session. */
export const screenDraftKey = (threadId: string, file: string) => `${PREFIX}${threadId}:${file}`;

export function loadScreenDraft(key: string): ScreenDraft | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) ?? "null") as Partial<ScreenDraft> | null;
    if (!v || typeof v !== "object" || !v.state || typeof v.state !== "object") return null;
    return { state: v.state, note: typeof v.note === "string" ? v.note : "" };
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
