// Wire types shared by the server and the web client. No imports: the web build reads this file too.

export type ScreenResult = {
  choices: string[];
  fields: Record<string, string>;
  ranks: Record<string, string[]>;
  sliders: Record<string, number>;
  comments: { selector: string; note: string }[];
  message: string;
};

export type QuestionOption = { label: string; description: string; preview?: string };
export type Question = { question: string; header: string; multiSelect: boolean; options: QuestionOption[] };

export type ApprovalCard = {
  id: string;
  kind: "approval";
  tool: string;
  /** Command, path or short input summary shown in the black box. */
  detail: string;
  /** Rule "Always" would add for this session, e.g. `Bash(npm test)`; null when the CLI offered none. */
  rule: string | null;
};
export type QuestionCard = { id: string; kind: "question"; questions: Question[] };
export type TrustCard = { id: string; kind: "trust"; cwd: string };
export type Card = ApprovalCard | QuestionCard | TrustCard;

export type ScreenCard = { id: string; file: string; index: number; total: number; url: string };

export type ChatEntry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; text: string }
  | { kind: "notice"; text: string };

export type AuthState = "starting" | "subscription" | "failed";

export type SessionContext = { cwd: string; forkOf: string | null; sessionId: string | null };

export type Handover = {
  command: string;
  cwd: string;
  sessionId: string;
  resultPath: string;
  originalId: string | null;
};

export type ServerMsg =
  | {
      type: "hello";
      context: SessionContext;
      auth: AuthState;
      chat: ChatEntry[];
      cards: Card[];
      screen: ScreenCard | null;
      busy: boolean;
      handover: Handover | null;
      stopped: boolean;
    }
  | { type: "chat"; entry: ChatEntry }
  | { type: "card"; card: Card }
  | { type: "card-closed"; id: string }
  | { type: "screen"; screen: ScreenCard }
  | { type: "screen-closed"; id: string; status: ScreenStatus }
  | { type: "auth"; auth: AuthState }
  | { type: "context"; context: SessionContext }
  | { type: "busy"; busy: boolean }
  | { type: "handover"; handover: Handover }
  | { type: "error"; message: string }
  | { type: "server-stopped" };

export type ScreenStatus = "sent" | "superseded" | "cancelled";

export type ApprovalAnswer = { decision: "allow" | "always" | "deny"; note?: string };
export type QuestionAnswer = { answers: Record<string, string>; annotations?: Record<string, { notes?: string }> };
export type TrustAnswer = { trusted: boolean };

export type ClientMsg =
  | { type: "send"; text: string }
  | { type: "answer"; id: string; answer: ApprovalAnswer | QuestionAnswer | TrustAnswer }
  | { type: "screen-submit"; id: string; result: unknown }
  | { type: "screen-event"; id: string; event: unknown }
  | { type: "back-to-cli" };

/** Caps ported from the old server (server.cjs:475-481) and applied to every input kind. */
export const CAPS = {
  entries: 50,
  label: 200,
  value: 2000,
  message: 20_000,
  wsPayload: 10 * 1024 * 1024,
} as const;
