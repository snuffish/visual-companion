import { EMPTY_USAGE, type SurfaceCard, type LiveCard, type LiveWhyRecord, type RecordSummary, type SkillRecordSummary, type ScreenDiffResult, type AuthState, type Card, type ContractStatus, type SessionSettings, type Handover, type ScreenCard, type ServerMsg, type SessionContext, type SessionSummary, type SessionMatch, type SlashCommandInfo, type SubagentInfo, type UsageInfo } from "../../shared/protocol";
import { follow, initialPane, paneReducer, type PaneEvent, type PaneState } from "./pane-view";

/** A pixel diff of two screens in the compare view, keyed `before|after`. */
export type DiffEntry = { loading: true } | { diff: ScreenDiffResult } | { error: string };
export const diffKey = (before: string, after: string) => `${before}|${after}`;

export type State = {
  diffs: Record<string, DiffEntry>;
  /** The last session export: where the server saved it, or why it failed; `pending` while it is made. */
  exported: { pending?: boolean; path?: string; error?: string } | null;
  connected: boolean;
  /** Several reconnects in a row failed: the server has likely stopped, not just blinked. */
  unreachable: boolean;
  context: SessionContext | null;
  auth: AuthState;
  /** Why Claude Code did not start, with auth "failed"; null otherwise or when the server gave no reason. */
  authError: string | null;
  /** This session reached "subscription" once: a later "failed" is not a failed start, so no overlay. */
  started: boolean;
  /** AG-UI thread id from hello; empty until the first hello. The chat lives in useChat, not here. */
  threadId: string;
  /** What the screen pane shows: the user's view choices, which the server's messages also move. */
  pane: PaneState;
  cards: Card[];
  /** Every screen waiting for the user (the inbox), in arrival order. */
  inbox: ScreenCard[];
  /** The inbox screen open in the pane; null when none waits (or between a supersede and its new version). */
  screen: ScreenCard | null;
  /** The newest screen that arrived while another was open: the app opens it, or toasts it when the user is mid-edit. */
  arrived: { id: string; n: number } | null;
  /** The screen the user last sent: shown dimmed until Claude shows the next one. */
  sentScreen: ScreenCard | null;
  /** Every screen shown so far, oldest first: the pane can step back through them. */
  screens: ScreenCard[];
  busy: boolean;
  usage: UsageInfo;
  commands: SlashCommandInfo[];
  handover: Handover | null;
  stopped: boolean;
  error: string | null;
  /** History panel data: the session list (null until asked) and the last preview loaded. */
  sessions: { list: SessionSummary[]; current: string | null } | null;
  preview: { sessionId: string; cwd: string; messages: unknown[] } | null;
  /** The preview asked for last until it arrives, with the error that came instead, if one did. */
  previewRequest: { sessionId: string; error: string | null } | null;
  /** The last content search answered, with the words it was for. */
  sessionMatches: { query: string; matches: SessionMatch[] } | null;
  /** Hellos received so far (first connect, reconnects, session switches): alerts reseed on each. */
  hellos: number;
  /** The current build contract, for the header chip. */
  contract: ContractStatus | null;
  /** History's Decisions tab: the repository's records (null until asked) and the record opened last. */
  records: { root: string; list: RecordSummary[]; skills?: SkillRecordSummary[] } | null;
  record: { id: string; md: string; mockupUrl: string | null } | null;
  /** Stopped, and the session can be started again in place: the pane offers Resume. */
  resumable: boolean;
  /** Model, effort and mode in effect, for the session menu; null until the first hello. */
  settings: SessionSettings | null;
  /** This session's subagents, in start order. */
  subagents: SubagentInfo[];
  /** The app open in the Live pane, if any. */
  live: LiveCard | null;
  /** Bumped each time the Live pane's notes reached Claude: the pane clears its queue. */
  liveSent: number;
  /** Bumped each time Claude opens an app (open_live), not on a hello: the Live pane comes up. */
  liveRaised: number;
  /** The compare view's notes reached Claude: how many times, so the newer screen reloads clean. */
  compareSent: number;
  /** live-why answers by pick (annotation id): the records behind elements picked in the Live pane (D7). */
  liveWhy: Record<string, { via: "source" | "selector"; records: LiveWhyRecord[]; note: string | null }>;
  /** A subagent note reached Claude: which subagent, bumped each time, so the viewer clears its box and pins. */
  noteSent: { id: string; n: number } | null;
  /** A2UI surfaces open (show_surface, experimental), oldest first; their messages live in the SurfaceStore. */
  surfaces: SurfaceCard[];
  /** The surface Claude showed or changed last, bumped each time: the surfaces pane comes up on it. */
  surfaceRaised: { id: string; n: number } | null;
  /** The surface rev an action was last sent from, per surface: "Sent to Claude" until the surface changes. */
  surfaceSent: Record<string, number>;
};

export const initialState: State = {
  diffs: {},
  connected: false,
  unreachable: false,
  context: null,
  auth: "starting",
  authError: null,
  started: false,
  threadId: "",
  pane: initialPane,
  cards: [],
  inbox: [],
  screen: null,
  arrived: null,
  sentScreen: null,
  screens: [],
  busy: false,
  usage: EMPTY_USAGE,
  commands: [],
  handover: null,
  stopped: false,
  error: null,
  sessions: null,
  preview: null,
  previewRequest: null,
  sessionMatches: null,
  hellos: 0,
  contract: null,
  records: null,
  record: null,
  exported: null,
  resumable: false,
  settings: null,
  subagents: [],
  live: null,
  liveSent: 0,
  liveRaised: 0,
  compareSent: 0,
  noteSent: null,
  liveWhy: {},
  surfaces: [],
  surfaceRaised: null,
  surfaceSent: {},
};

/** Failed reconnects in a row (about 15 s of backoff) before the bar says the server is gone. */
export const UNREACHABLE_AFTER = 5;

export type Action =
  | ServerMsg
  | { type: "connected"; connected: boolean; failures?: number }
  | { type: "dismiss-error" }
  | { type: "diff-requested"; before: string; after: string }
  | { type: "export-requested" }
  | { type: "preview-requested"; sessionId: string }
  /** The user opened an inbox screen in the pane. */
  | { type: "view-screen"; id: string }
  /** The user changed what the screen pane shows. */
  | { type: "pane"; event: PaneEvent };

/** Where a screen's confidence puts it in the inbox: unsure first, unmarked between medium and high. */
const CONFIDENCE_RANK: Record<string, number> = { low: 0, medium: 1, high: 3 };
const confidenceRank = (c: ScreenCard) => (c.confidence ? CONFIDENCE_RANK[c.confidence]! : 2);

/** Inbox order: low, medium, unmarked, high confidence; ties oldest first. */
export function inboxOrder(list: ScreenCard[]): ScreenCard[] {
  return [...list].sort((a, b) => confidenceRank(a) - confidenceRank(b) || (a.openedAt ?? 0) - (b.openedAt ?? 0));
}

export function reduce(s: State, a: Action): State {
  if (a.type === "pane") return { ...s, pane: paneReducer(s.pane, a.event) };
  const n = reduceMsg(s, a);
  const pane = follow(n.pane, {
    screenChanged: s.screen?.id !== n.screen?.id,
    liveRaised: n.liveRaised !== s.liveRaised && n.liveRaised > 0,
    surfaceRaised: n.surfaceRaised !== s.surfaceRaised && n.surfaceRaised ? n.surfaceRaised.id : null,
    surfacesGone: n.surfaces.length !== s.surfaces.length && !n.surfaces.length,
    threadChanged: n.threadId !== s.threadId,
  });
  return pane === n.pane ? n : { ...n, pane };
}

function reduceMsg(s: State, a: Exclude<Action, { type: "pane" }>): State {
  switch (a.type) {
    case "connected":
      return { ...s, connected: a.connected, unreachable: !a.connected && (a.failures ?? 0) >= UNREACHABLE_AFTER };
    case "hello": {
      const inbox = a.openScreens ?? [];
      // The screen in view stays in view while it still waits; otherwise the first in inbox order.
      const screen = inbox.find((c) => c.id === s.screen?.id) ?? inboxOrder(inbox)[0] ?? null;
      return {
        ...s,
        context: a.context,
        auth: a.auth,
        authError: a.authError ?? null,
        started: a.auth === "subscription" || (a.threadId === s.threadId && s.started),
        threadId: a.threadId,
        cards: a.cards,
        inbox,
        screen,
        arrived: null,
        // A new thread id is another session: the last session's sent screen does not belong to it.
        sentScreen: screen || a.threadId !== s.threadId ? null : s.sentScreen,
        screens: a.screens ?? s.screens,
        busy: a.busy,
        usage: a.usage ?? s.usage,
        commands: a.commands ?? [],
        handover: a.handover,
        stopped: a.stopped,
        hellos: s.hellos + 1,
        contract: a.contract ?? null,
        resumable: a.resumable ?? false,
        settings: a.settings ?? s.settings,
        subagents: a.subagents ?? [],
        live: a.live ?? null,
        surfaces: (a.surfaces ?? []).map((l) => l.surface),
        // After a reload with no screen waiting, the surfaces come back up, on the newest.
        surfaceRaised:
          a.surfaces?.length && !screen ? { id: a.surfaces[a.surfaces.length - 1]!.surface.id, n: (s.surfaceRaised?.n ?? 0) + 1 } : s.surfaceRaised,
      };
    }
    case "surface": {
      const known = s.surfaces.some((x) => x.id === a.surface.id);
      const surfaces = known ? s.surfaces.map((x) => (x.id === a.surface.id ? a.surface : x)) : [...s.surfaces, a.surface];
      // A surface shown (anew) brings the pane up; an update to one does not pull the user off a screen.
      return a.reset ? { ...s, surfaces, surfaceRaised: { id: a.surface.id, n: (s.surfaceRaised?.n ?? 0) + 1 } } : { ...s, surfaces };
    }
    case "surface-closed": {
      const { [a.id]: _gone, ...surfaceSent } = s.surfaceSent;
      return { ...s, surfaces: s.surfaces.filter((x) => x.id !== a.id), surfaceSent };
    }
    case "surface-sent": {
      const card = s.surfaces.find((x) => x.id === a.id);
      return card ? { ...s, surfaceSent: { ...s.surfaceSent, [a.id]: card.rev } } : s;
    }
    case "view-screen": {
      const card = s.inbox.find((c) => c.id === a.id);
      return card ? { ...s, screen: card, sentScreen: null } : s;
    }
    case "subagent": {
      const at = s.subagents.findIndex((x) => x.id === a.subagent.id);
      const subagents = at < 0 ? [...s.subagents, a.subagent] : s.subagents.map((x, i) => (i === at ? a.subagent : x));
      return { ...s, subagents };
    }
    case "agui":
      return s; // chunks go to useChat through ChatConnection
    case "card":
      return s.cards.some((c) => c.id === a.card.id) ? s : { ...s, cards: [...s.cards, a.card] };
    case "card-closed":
      return { ...s, cards: s.cards.filter((c) => c.id !== a.id) };
    case "screen": {
      // The same id again is an open screen updated in place (a new rev): replace its card.
      const known = s.inbox.some((x) => x.id === a.screen.id);
      const inbox = known ? s.inbox.map((x) => (x.id === a.screen.id ? a.screen : x)) : [...s.inbox, a.screen];
      const screens = s.screens.some((x) => x.id === a.screen.id) ? s.screens.map((x) => (x.id === a.screen.id ? a.screen : x)) : [...s.screens, a.screen];
      if (known) return { ...s, inbox, screens, screen: s.screen?.id === a.screen.id ? a.screen : s.screen };
      // Nothing open: the new screen takes the pane. Otherwise the app decides (mid-edit keeps the open one).
      if (!s.screen) return { ...s, inbox, screens, screen: a.screen, sentScreen: null };
      return { ...s, inbox, screens, arrived: { id: a.screen.id, n: (s.arrived?.n ?? 0) + 1 } };
    }
    case "screen-closed": {
      const inbox = s.inbox.filter((x) => x.id !== a.id);
      const arrived = s.arrived?.id === a.id ? null : s.arrived;
      // The outcome goes on the card first, whichever screen closed: the strip shows it for every screen.
      const outcome = a.outcome;
      const screens = outcome ? s.screens.map((x) => (x.id === a.id ? { ...x, outcome } : x)) : s.screens;
      if (s.screen?.id !== a.id) return { ...s, inbox, arrived, screens };
      // A superseded screen's new version arrives next and takes its place; after Send or a cancel, the next in the inbox.
      const next = a.status === "superseded" ? null : (inboxOrder(inbox)[0] ?? null);
      const closed = screens.find((x) => x.id === a.id) ?? s.screen;
      return { ...s, inbox, arrived, screens, screen: next, sentScreen: a.status === "sent" && !next ? closed : null };
    }
    case "auth":
      return { ...s, auth: a.auth, authError: a.error ?? null, started: s.started || a.auth === "subscription" };
    case "context":
      return { ...s, context: a.context };
    case "busy":
      return { ...s, busy: a.busy };
    case "usage":
      return { ...s, usage: a.usage };
    case "commands":
      return { ...s, commands: a.commands };
    case "handover":
      return { ...s, handover: a.handover, stopped: true, cards: [], inbox: [], screen: null, arrived: null, sentScreen: null, busy: false };
    case "server-stopped":
      return { ...s, stopped: true, cards: [], inbox: [], screen: null, arrived: null, sentScreen: null, busy: false, resumable: a.resumable ?? false };
    case "error":
      // The server's error carries no request id: one that arrives while a preview is pending is that preview's.
      return { ...s, error: a.message, previewRequest: s.previewRequest && !s.previewRequest.error ? { ...s.previewRequest, error: a.message } : s.previewRequest };
    case "preview-requested":
      return { ...s, previewRequest: { sessionId: a.sessionId, error: null } };
    case "dev-reload":
      // The connection reloads the page before this arrives here; nothing to keep.
      return s;
    case "diff-requested":
      return { ...s, diffs: { ...s.diffs, [diffKey(a.before, a.after)]: { loading: true } } };
    case "screen-diff":
      return { ...s, diffs: { ...s.diffs, [diffKey(a.before, a.after)]: a.diff ? { diff: a.diff } : { error: a.error ?? "The diff failed." } } };
    case "export-requested":
      return { ...s, exported: { pending: true } };
    case "session-export":
      return { ...s, exported: a.error ? { error: a.error } : { path: a.path } };
    case "dismiss-error":
      return { ...s, error: null };
    case "sessions":
      return { ...s, sessions: { list: a.sessions, current: a.current } };
    case "contract":
      return { ...s, contract: a.contract };
    case "live":
      return { ...s, live: a.live, liveRaised: a.live?.by === "claude" ? s.liveRaised + 1 : s.liveRaised };
    case "live-why-result":
      return { ...s, liveWhy: { ...s.liveWhy, [a.pick]: { via: a.via, records: a.records, note: a.note } } };
    case "subagent-note-sent":
      return { ...s, noteSent: { id: a.id, n: (s.noteSent?.n ?? 0) + 1 } };
    case "compare-sent":
      return { ...s, compareSent: s.compareSent + 1 };
    case "live-sent":
      return { ...s, liveSent: s.liveSent + 1 };
    case "session-settings":
      return { ...s, settings: a.settings };
    case "session-preview":
      return { ...s, preview: { sessionId: a.sessionId, cwd: a.cwd, messages: a.messages }, previewRequest: s.previewRequest?.sessionId === a.sessionId ? null : s.previewRequest };
    case "session-matches":
      return { ...s, sessionMatches: { query: a.query, matches: a.matches } };
    case "records":
      return { ...s, records: { root: a.root, list: a.records, skills: a.skillRecords ?? [] } };
    case "record":
      return { ...s, record: { id: a.id, md: a.md, mockupUrl: a.mockupUrl } };
  }
}

/**
 * The connecting overlay's state: "starting" until Claude Code is ready, "failed" when it did not start,
 * null when the page is usable. A trust card waiting in the chat lifts it, or the start could never finish;
 * a stopped or handed-over session and a failure after a good start get none.
 */
export function connectingState(s: State): "starting" | "failed" | null {
  if (s.handover || s.stopped) return null;
  if (s.auth === "failed") return s.started ? null : "failed";
  if (s.auth === "subscription") return null;
  return s.cards.some((c) => c.kind === "trust") ? null : "starting";
}

/** Header text "<cwd> · fork of <8-char id>". */
export function contextLine(c: SessionContext | null, handover: Handover | null): string {
  if (!c) return "";
  if (handover) return `${c.cwd} · session ${handover.sessionId.slice(0, 8) || "none"}`;
  if (c.resumed && c.sessionId) return `${c.cwd} · session ${c.sessionId.slice(0, 8)}`;
  return c.forkOf ? `${c.cwd} · fork of ${c.forkOf.slice(0, 8)}` : `${c.cwd} · new session`;
}
