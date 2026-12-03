import type { AuthState, Card, ChatEntry, Handover, ScreenCard, ServerMsg, SessionContext } from "../../server/protocol";

export type State = {
  connected: boolean;
  context: SessionContext | null;
  auth: AuthState;
  chat: ChatEntry[];
  cards: Card[];
  screen: ScreenCard | null;
  busy: boolean;
  handover: Handover | null;
  stopped: boolean;
  error: string | null;
};

export const initialState: State = {
  connected: false,
  context: null,
  auth: "starting",
  chat: [],
  cards: [],
  screen: null,
  busy: false,
  handover: null,
  stopped: false,
  error: null,
};

export type Action = ServerMsg | { type: "connected"; connected: boolean } | { type: "dismiss-error" };

export function reduce(s: State, a: Action): State {
  switch (a.type) {
    case "connected":
      return { ...s, connected: a.connected };
    case "hello":
      return {
        ...s,
        context: a.context,
        auth: a.auth,
        chat: a.chat,
        cards: a.cards,
        screen: a.screen,
        busy: a.busy,
        handover: a.handover,
        stopped: a.stopped,
      };
    case "chat":
      return { ...s, chat: [...s.chat, a.entry] };
    case "card":
      return s.cards.some((c) => c.id === a.card.id) ? s : { ...s, cards: [...s.cards, a.card] };
    case "card-closed":
      return { ...s, cards: s.cards.filter((c) => c.id !== a.id) };
    case "screen":
      return { ...s, screen: a.screen };
    case "screen-closed":
      return s.screen?.id === a.id ? { ...s, screen: null } : s;
    case "auth":
      return { ...s, auth: a.auth };
    case "context":
      return { ...s, context: a.context };
    case "busy":
      return { ...s, busy: a.busy };
    case "handover":
      return { ...s, handover: a.handover, stopped: true, cards: [], screen: null, busy: false };
    case "server-stopped":
      return { ...s, stopped: true, cards: [], screen: null, busy: false };
    case "error":
      return { ...s, error: a.message };
    case "dismiss-error":
      return { ...s, error: null };
  }
}

/** Header text "<cwd> · fork of <8-char id>". */
export function contextLine(c: SessionContext | null, handover: Handover | null): string {
  if (!c) return "";
  if (handover) return `${c.cwd} · session ${handover.sessionId.slice(0, 8) || "none"}`;
  return c.forkOf ? `${c.cwd} · fork of ${c.forkOf.slice(0, 8)}` : `${c.cwd} · new session`;
}
