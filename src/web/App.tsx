import { useChat } from "@tanstack/ai-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode, type UIEvent } from "react";
import type { Card, ClientMsg } from "../shared/protocol";
import type { LiveAnnotation, ScreenState } from "../shared/frame-protocol";
import { createToaster, Toast, ToastAction, ToastClose, ToastRegion, ToastTitle } from "@ui-sdk/react/toast";
import { useRailSplit } from "./panes/Splitter";
import { HotkeysProvider, matchesKeyboardEvent, useAppHotkeys, useHotkey, type AppHotkey } from "@tanstack/react-hotkeys";
import { AppHotkeysRoot, Kbd, ShortcutsDialog } from "./chrome/Hotkeys";
import { toolResults, Working } from "./chat/Progress";
import { useAttachments, type Attachments } from "./chat/attachments";
import { appendQuote, QuoteButton, quoteBlock, useChatSelection, type QuoteSelection } from "./chat/Quote";
import type { ContentPart } from "@tanstack/ai";
import { ApprovalCardView } from "./chat/ApprovalCard";
import { ChatItem, finalReplies, partText } from "./chat/ChatItem";
import { Composer } from "./chat/Composer";
import { SubagentBar, SubagentPanel } from "./chat/Subagents";
import { TrustCardView } from "./chat/TrustCard";
import { BackToCliDialog } from "./chrome/BackToCliDialog";
import { HandoverPage } from "./chrome/HandoverPage";
import { badgeOf, TopBar } from "./chrome/TopBar";
import { RailStrip } from "./chrome/RailStrip";
import { DrawerHeader } from "./chrome/DrawerHeader";
import { MoreMenu } from "./chrome/MoreMenu";
import { PhoneBar, type PhoneTab } from "./chrome/PhoneBar";
import { BodyLayout } from "./panes/BodyLayout";
import { PHONE_QUERY, useMediaQuery } from "./state/useMediaQuery";
import { ConnectingOverlay } from "./chrome/ConnectingOverlay";
import { ChatConnection } from "./state/chat-connection";
import { HistoryPanel } from "./panes/HistoryPanel";
import { clearScreenDraft, screenDraftKey } from "./state/screen-draft";
import { ComparePane, previousVersion } from "./panes/ComparePane";
import { Connection, type Dropped } from "./state/connection";
import { QuestionPrompt } from "./panes/QuestionPane";
import { ACCEPT_KEY, ScreenPane, type ScreenNav, type ScreenPaneHandle } from "./panes/ScreenPane";
import type { ScreenBrowse } from "./panes/ContactStrip";
import { FINDER_KEY, FINDER_TIMEOUT, SHEET_KEY } from "./chrome/pane-keys";
import { openTarget, pad, topicOf, topicsOf } from "./state/screen-topics";
import { LIVE_KEY, LivePane } from "./panes/LivePane";
import type { SurfaceStore } from "./surfaces/surface-store";
import { LazySurfaces } from "./surfaces/lazy";

// The A2UI renderer is a chunk of its own, loaded with the first surface.
const SurfacePane = lazy(() => import("./panes/SurfacePane").then((m) => ({ default: m.SurfacePane })));
import { askerTag, InboxButton, INBOX_KEY } from "./panes/Inbox";
import { connectingState, contextLine, diffKey, inboxOrder, initialState, reduce, type State } from "./state/state";
import { paneShown, type PaneEvent } from "./state/pane-view";
import { useAttention } from "./state/attention";
import { AlertsToggle } from "./chrome/AlertsToggle";
import { ContractChip, contractLine } from "./chrome/ContractChip";
import { modelLabel, SessionMenu } from "./chrome/SessionMenu";
import { usageLine } from "./chrome/UsageMeter";

/** What the app keeps of the chat: the reply count (the strip's unread) and the last reply (the latest line). */
export type ChatInfo = { replies: number; latest: string };

/** Starter chips in an empty chat: each puts a skill command in the composer. */
const STARTERS: [string, string][] = [
  ["Redesign a page", "/vc:redesign "],
  ["Map this folder", "/vc:explain "],
  ["Help me debug", "/vc:debug "],
];

/**
 * The chat column: useChat over the app's WebSocket, the cards and the composer.
 * Mounted once the first hello gave the thread id (useChat needs it at start).
 */
function Rail(props: {
  threadId: string;
  chatConn: ChatConnection;
  state: State;
  draft: string;
  setDraft: (v: string) => void;
  live: boolean;
  send: (m: ClientMsg) => void;
  sendScreen: () => Promise<void>;
  attachments: Attachments;
  focusSignal: number;
  /** The drawer's top: folder, menu and status. */
  header?: ReactNode;
  /** Reports the assistant replies so far and the last one, for the strip's unread count and the latest line. */
  onChatInfo?: (info: ChatInfo) => void;
}) {
  const { state, send, onChatInfo } = props;
  const { attachments } = props.attachments;
  const { messages, sendMessage } = useChat({ connection: props.chatConn, threadId: props.threadId, live: true });
  const chatEnd = useRef<HTMLDivElement>(null);
  const results = useMemo(() => toolResults(messages), [messages]);
  useEffect(() => {
    const replies = messages.filter((m) => m.role === "assistant");
    const last = replies[replies.length - 1];
    onChatInfo?.({ replies: replies.length, latest: last ? partText(last).trim() : "" });
  }, [messages, onChatInfo]);
  const replies = useMemo(() => finalReplies(messages, state.busy), [messages, state.busy]);
  const [since, setSince] = useState(() => Date.now());
  useEffect(() => {
    if (state.busy) setSince(Date.now());
  }, [state.busy]);
  const working = state.busy && !state.cards.length && !state.screen;
  const stop = () => send({ type: "interrupt" });
  /** The subagent viewer: closed, or open on a task id (null picks the newest). */
  const [agentView, setAgentView] = useState<{ id: string | null } | null>(null);
  const agentByCall = useMemo(() => new Map(state.subagents.flatMap((s) => (s.toolUseId ? [[s.toolUseId, s.id] as const] : []))), [state.subagents]);
  const openAgent = useCallback(
    (toolCallId: string) => {
      const id = agentByCall.get(toolCallId);
      return id ? () => setAgentView({ id }) : undefined;
    },
    [agentByCall],
  );

  // Follow new output only while the reader is at the bottom; scrolling up to read history unpins it.
  const pinned = useRef(true);
  const onChatScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };
  // Braces matter: Chromium's scrollIntoView returns a Promise, and an effect's return value is its cleanup.
  useEffect(() => {
    if (pinned.current) chatEnd.current?.scrollIntoView?.({ block: "end" });
  }, [messages, state.cards.length, working]);

  /** The user's sent messages, oldest first, for Arrow Up in the composer. */
  const sent = useMemo(() => {
    const list: string[] = [];
    for (const m of messages) {
      if (m.role !== "user") continue;
      const text = partText(m);
      if (text.trim() && list[list.length - 1] !== text) list.push(text);
    }
    return list;
  }, [messages]);

  const canRewind = props.live && !state.busy;
  const rewind = (m: (typeof messages)[number]) => {
    send({ type: "rewind", messageId: m.id });
    props.setDraft(partText(m));
  };

  const onComposerSend = (text: string) => {
    pinned.current = true;
    if (state.screen) return void props.sendScreen();
    const bash = /^\s*!([\s\S]*)$/.exec(text);
    if (bash && !attachments.length) {
      const command = bash[1]!.trim();
      if (command) {
        send({ type: "bash", command });
        props.setDraft("");
      }
      return;
    }
    const images = props.attachments.take();
    if (images.length) {
      const content: ContentPart[] = images.map((a) => ({ type: "image", source: { type: "data", value: a.data, mimeType: a.mimeType } }));
      if (text.trim()) content.push({ type: "text", content: text });
      void sendMessage({ content });
    } else void sendMessage(text);
    props.setDraft("");
  };

  return (
    <div className="rail">
      {props.header}
      <div className="chat" aria-live="polite" onScroll={onChatScroll}>
        {messages.length === 0 && !working && (
          <div className="starter-chips">
            {STARTERS.map(([label, command]) => (
              <button key={command} className="btn-ghost" onClick={() => props.setDraft(command)}>
                {label}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <ChatItem
            key={m.id}
            message={m}
            results={results}
            live={state.busy && i === messages.length - 1}
            onRewind={canRewind && m.role === "user" ? () => rewind(m) : undefined}
            onOpenAgent={openAgent}
            replies={replies}
          />
        ))}
        {state.cards.map((card: Card) =>
          card.kind === "approval" ? (
            <ApprovalCardView key={card.id} card={card} onAnswer={(answer) => send({ type: "answer", id: card.id, answer })} />
          ) : card.kind === "trust" ? (
            <TrustCardView key={card.id} card={card} onAnswer={(trusted) => send({ type: "answer", id: card.id, answer: { trusted } })} />
          ) : (
            <QuestionPrompt key={card.id} card={card} onAnswer={(answer) => send({ type: "answer", id: card.id, answer })} />
          ),
        )}
        {working && <Working messages={messages} results={results} since={since} onStop={stop} />}
        <div ref={chatEnd} />
      </div>
      <SubagentBar subagents={state.subagents} onOpen={(id) => setAgentView({ id })} onStop={props.live ? (id) => send({ type: "stop-subagent", id }) : undefined} />
      {agentView && (
        <SubagentPanel
          subagents={state.subagents}
          selected={agentView.id}
          onSelect={(id) => setAgentView({ id })}
          onClose={() => setAgentView(null)}
          onStop={(id) => send({ type: "stop-subagent", id })}
          onNote={(id, text, pins) => send({ type: "subagent-note", id, text, pins })}
          noteSent={state.noteSent}
          disabled={!props.live || !state.connected}
        />
      )}
      <Composer
        disabled={!props.live}
        value={props.draft}
        onChange={props.setDraft}
        onSend={onComposerSend}
        onEscape={state.busy ? stop : undefined}
        attachments={attachments}
        onAttach={(files) => void props.attachments.attach(files)}
        onRemoveAttachment={props.attachments.remove}
        focusSignal={props.focusSignal}
        commands={state.commands}
        history={sent}
      />
    </div>
  );
}

export function App({ connect = true }: { connect?: boolean }) {
  return (
    <AppHotkeysRoot>
      <AppBody connect={connect} />
    </AppHotkeysRoot>
  );
}

const RAIL_HOTKEY_STEP = 48;
const ERROR_TOAST = "error";
const ARRIVED_TOAST = "screen-arrived";

const DRAFT_KEY = "vc.draft.";

function loadDraft(threadId: string): string {
  try {
    return sessionStorage.getItem(DRAFT_KEY + threadId) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(threadId: string, text: string): void {
  try {
    if (text) sessionStorage.setItem(DRAFT_KEY + threadId, text);
    else sessionStorage.removeItem(DRAFT_KEY + threadId);
  } catch {
    // storage full or blocked: the draft just doesn't survive a reload
  }
}

function droppedNotice(d: Dropped): string {
  const n = d.count === 1 ? "A message" : `${d.count} messages`;
  return d.reason === "session-changed"
    ? `${n} typed while offline ${d.count === 1 ? "was" : "were"} not sent: the session changed in another tab.`
    : `${n} could not be queued while offline. Wait for the connection, then send again.`;
}

function AppBody({ connect }: { connect: boolean }) {
  const [state, dispatch] = useReducer(reduce, initialState);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState(false);
  const split = useRailSplit();
  const [toaster] = useState(() => createToaster());
  useEffect(() => () => toaster.dismiss(), [toaster]);
  const conn = useRef<Connection | null>(null);
  const pane = useRef<ScreenPaneHandle>(null);
  // One ChatConnection per thread: after a session switch the old Rail must not swallow the new snapshot.
  const newChat = useCallback((threadId: string) => ({ threadId, conn: new ChatConnection((m) => conn.current?.send(m)) }), []);
  const chatRef = useRef(newChat(""));
  const [chatConn, setChatConn] = useState(chatRef.current.conn);
  // A2UI surfaces (experimental): one processor for the tab, loaded with the first surface; a Button's action goes to the server.
  const [surfaceStore, setSurfaceStore] = useState<SurfaceStore | null>(null);
  const lazySurfaces = useRef<LazySurfaces | null>(null);
  const surfaces = useCallback(() => (lazySurfaces.current ??= new LazySurfaces((action) => conn.current?.send({ type: "surface-action", action }), setSurfaceStore)), []);
  // Alerts start after the first hello; each hello (reconnects too) reseeds what was already seen.
  useAttention(state, state.hellos > 0);

  useEffect(() => {
    if (!connect) return;
    const c = new Connection(
      (m) => {
        if (m.type === "hello" && m.threadId !== chatRef.current.threadId) {
          chatRef.current = newChat(m.threadId);
          setChatConn(chatRef.current.conn);
        }
        if (m.type === "session-export" && m.html && m.name) downloadFile(m.name, m.html, "text/html");
        if (m.type === "session-export" && m.error) dispatch({ type: "error", message: `Export failed: ${m.error}` });
        // The A2UI state lives in the store (mutable models); the reducer keeps only the surface cards.
        surfaces().handle(m);
        dispatch(m.type === "session-export" ? { ...m, html: undefined } : m);
        // useChat applies the transcript and the live chunks; a hello is a fresh snapshot of the transcript.
        if (m.type === "hello") chatRef.current.conn.push({ type: "MESSAGES_SNAPSHOT", messages: m.messages, timestamp: Date.now() });
        else if (m.type === "agui") chatRef.current.conn.push(m.chunk);
      },
      (connected, failures) => dispatch({ type: "connected", connected, failures }),
      (d) => dispatch({ type: "error", message: droppedNotice(d) }),
    );
    conn.current = c;
    c.open();
    return () => c.close();
  }, [connect, newChat, surfaces]);

  // The composer's text survives a reload: kept per session in this tab's sessionStorage.
  const draftThread = useRef("");
  useEffect(() => {
    if (!state.threadId || state.threadId === draftThread.current) return;
    const first = draftThread.current === "";
    draftThread.current = state.threadId;
    const saved = loadDraft(state.threadId);
    setDraft((d) => (first && d ? d : saved));
  }, [state.threadId]);
  useEffect(() => {
    if (draftThread.current) saveDraft(draftThread.current, draft);
  }, [draft]);

  // A screen that stops waiting (sent, superseded, cancelled) has no picks left to save. One still in the
  // inbox keeps its draft while another is in view, so the user can come back to it.
  const waitingDrafts = useRef(new Map<string, string>());
  useEffect(() => {
    const now = new Map(state.threadId ? state.inbox.map((c) => [c.id, screenDraftKey(state.threadId, c.file)] as const) : []);
    for (const [id, key] of waitingDrafts.current) if (!now.has(id)) clearScreenDraft(key);
    waitingDrafts.current = now;
  }, [state.inbox, state.threadId]);

  /** A screen that arrived while another was open: it opens unless the user is mid-edit; then a toast names it. */
  const arrivedId = useRef<string | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  useEffect(() => {
    const a = state.arrived;
    if (!a) return;
    const card = state.inbox.find((c) => c.id === a.id);
    if (!card) return;
    if (!pane.current?.dirty()) {
      dispatch({ type: "view-screen", id: a.id });
      return;
    }
    arrivedId.current = a.id;
    toaster.info(`${card.file} from ${askerTag(card.asker)} waits in the Inbox.`, {
      id: ARRIVED_TOAST,
      duration: 6000,
      action: { label: "Open", onAction: () => dispatch({ type: "view-screen", id: a.id }) },
      onDismiss: () => {
        if (arrivedId.current === a.id) arrivedId.current = null;
      },
    });
    // Read state through the arrival only: a later inbox change must not re-run this.
  }, [state.arrived]);
  // The toast goes when its screen is gone from the inbox or is already in view.
  useEffect(() => {
    const id = arrivedId.current;
    if (id && (!state.inbox.some((c) => c.id === id) || state.screen?.id === id)) toaster.dismiss(ARRIVED_TOAST);
  }, [state.inbox, state.screen?.id, toaster]);
  const inboxItems = useMemo(() => inboxOrder(state.inbox), [state.inbox]);

  const [historyOpen, setHistoryOpen] = useState(false);
  /** The record the History panel opens on (Decisions tab), from the Live pane's "why" card. */
  const [historyRecord, setHistoryRecord] = useState<string | null>(null);
  const openHistory = () => {
    setHistoryRecord(null);
    setHistoryOpen(true);
    send({ type: "list-sessions" });
  };
  const openRecord = (id: string) => {
    setHistoryRecord(id);
    setHistoryOpen(true);
    send({ type: "list-records" });
    send({ type: "open-record", id });
  };
  // A switch (or a new session) arrives as a hello with a new thread id: that ends the panel's job.
  useEffect(() => setHistoryOpen(false), [state.threadId]);

  // One error toast, replaced by id. It stays until the user closes it (or the error clears).
  useEffect(() => {
    if (!state.error) return void toaster.dismiss(ERROR_TOAST);
    toaster.error(state.error, { id: ERROR_TOAST, duration: Infinity, onDismiss: () => dispatch({ type: "dismiss-error" }) });
  }, [state.error, toaster]);

  const [quote, setQuote] = useState<QuoteSelection | null>(null);
  /** Below 768px the rail and the pane are tabs; `tab` lives here so it survives crossing 768px both ways. */
  const phone = useMediaQuery(PHONE_QUERY);
  const [tab, setTab] = useState<PhoneTab>("chat");
  /** The screen fills the window: the chat rail is hidden until restored. Never on the phone, where tabs do it. */
  const [maximizedWish, setMaximized] = useState(false);
  const maximized = maximizedWish && !phone;
  const toggleMax = phone ? undefined : () => setMaximized((m) => !m);
  // The drawer closes when a new screen arrives and opens when a turn ends with none waiting. A click on Chat (or the key) wins until the next one.
  const screenId = state.screen?.id ?? null;
  const shownScreen = useRef<string | null>(null);
  useEffect(() => {
    if (screenId && screenId !== shownScreen.current) setMaximized(true);
    shownScreen.current = screenId;
  }, [screenId]);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !state.busy && !state.screen) setMaximized(false);
    wasBusy.current = state.busy;
  }, [state.busy, state.screen]);
  // A question or permission card blocks Claude until it is answered, and it lives in the chat: open the drawer.
  const cardCount = state.cards.length;
  const seenCards = useRef(0);
  useEffect(() => {
    if (cardCount > seenCards.current) setMaximized(false);
    seenCards.current = cardCount;
  }, [cardCount]);
  // The strip's unread count: assistant replies since the drawer closed. The latest line shows the last one.
  const [chatInfo, setChatInfo] = useState<ChatInfo>({ replies: 0, latest: "" });
  const [seenReplies, setSeenReplies] = useState(0);
  useEffect(() => {
    if (!maximized) setSeenReplies(chatInfo.replies);
  }, [maximized, chatInfo.replies]);
  const unread = maximized ? Math.max(0, chatInfo.replies - seenReplies) : 0;
  const [latestHidden, setLatestHidden] = useState(false);
  useEffect(() => {
    if (state.busy) setLatestHidden(false);
  }, [state.busy]);
  const [focusSignal, setFocusSignal] = useState(0);
  // Focusing the composer needs the chat in view.
  const focusChat = () => {
    setMaximized(false);
    setTab("chat");
    setFocusSignal((n) => n + 1);
  };
  const chatRoot = useCallback(() => document.querySelector(".rail .chat"), []);
  const onChatSelection = useCallback((q: QuoteSelection | null) => setQuote((prev) => q ?? (prev?.source === "chat" ? null : prev)), []);
  const onScreenSelection = useCallback((q: QuoteSelection | null) => setQuote((prev) => q ?? (prev?.source === "screen" ? null : prev)), []);
  const dismissQuote = useCallback(() => setQuote(null), []);
  useChatSelection(chatRoot, onChatSelection);
  const insertQuote = () => {
    if (!quote) return;
    setDraft((d) => appendQuote(d, quoteBlock(quote.text, quote.file)));
    setQuote(null);
    document.getSelection()?.removeAllRanges();
    focusChat();
  };

  const send = useCallback((m: ClientMsg) => conn.current?.send(m), []);
  const onError = useCallback((message: string) => dispatch({ type: "error", message }), []);
  const attachments = useAttachments(onError);
  // Pasted images belong to the session they were pasted in.
  const { take: dropAttachments } = attachments;
  useEffect(() => void dropAttachments(), [state.threadId, dropAttachments]);
  const onScreenEvent = useCallback((event: unknown) => {
    if (state.screen) send({ type: "screen-event", id: state.screen.id, event });
  }, [send, state.screen]);

  /** What every Send carries besides its picks: the pane's note, then any composer text, and the pasted images. Empties the composer. */
  const takeMessage = (note: string) => {
    const message = [note, draft.trim()].filter(Boolean).join("\n\n");
    const images = attachments.take().map(({ mimeType, data }) => ({ mimeType, data }));
    setDraft("");
    return { message, ...(images.length ? { images } : {}) };
  };

  /** A screen Send is waiting for the frame's picks: a second click, Enter or hotkey before they land sends nothing. */
  const screenSending = useRef(false);
  /** Send to Claude: the frame's picks; the message is the footer's note, then any composer text. */
  const sendScreen = async () => {
    const screen = state.screen;
    if (!screen || !pane.current || screenSending.current) return;
    screenSending.current = true;
    try {
      const note = pane.current.note();
      const verdict = pane.current.verdict();
      const { combined, ...picks } = await pane.current.collect();
      const { message, ...images } = takeMessage(note);
      send({
        type: "screen-submit",
        id: screen.id,
        result: { ...picks, message, ...(verdict !== "decide" ? { verdict } : {}) },
        ...images,
        ...(combined ? { combined } : {}),
      });
    } finally {
      screenSending.current = false;
    }
  };

  /** Accept recommended: the frame picks the recommendation; it goes to Claude with the note, like Send. */
  const acceptScreen = async () => {
    const screen = state.screen;
    if (!screen || !pane.current) return;
    const got = await pane.current.accept();
    if (!got) return;
    const { combined: _combined, ...picks } = got;
    const { message, ...images } = takeMessage(pane.current.note());
    send({ type: "screen-submit", id: screen.id, result: { ...picks, message }, ...images });
  };

  /** Send to Claude from the Live pane: its notes and note, then any composer text and pasted images. */
  const liveSend = useRef<(() => void) | null>(null);
  const sendLive = (annotations: LiveAnnotation[], note: string) => send({ type: "live-submit", annotations, ...takeMessage(note) });

  /** Send to Claude from the compare view: notes on the newer screen, then any composer text and images. */
  const compareSend = useRef<(() => void) | null>(null);
  const sendCompare = (before: string, after: string, result: ScreenState, note: string) => send({ type: "compare-submit", before, after, result, ...takeMessage(note) });

  const goBack = async () => {
    setConfirming(false);
    if (state.screen && pane.current) {
      const { combined: _combined, ...picks } = await pane.current.collect();
      send({ type: "screen-event", id: state.screen.id, event: { type: "left-for-cli", ...picks } });
    }
    send({ type: "back-to-cli" });
  };

  const live = !state.stopped && state.auth !== "failed";
  const exportSession =
    state.threadId && state.connected
      ? () => {
          dispatch({ type: "export-requested" });
          send({ type: "export-session" });
        }
      : undefined;

  // What the pane shows lives in the reducer (`state.pane`, pane-view.ts): a new screen, open_live, a surface
  // and a new session move it there, so no effect here resets it.
  const active = state.screen ?? state.sentScreen;
  const paneView = state.pane;
  const toPane = (event: PaneEvent) => dispatch({ type: "pane", event });
  const { viewing, live: liveOpen, surfacePick } = paneView;
  const setLiveOpen = (open: boolean | "toggle") => toPane({ type: "live", open });
  const openSurfaces = state.surfaces.length ? () => toPane({ type: "surfaces", open: true }) : undefined;
  const viewIndex = viewing ? state.screens.findIndex((s) => s.id === viewing) : -1;
  const previewed = viewIndex >= 0 && state.screens[viewIndex]!.id !== active?.id ? state.screens[viewIndex]! : null;
  const shown = previewed ?? active;
  const topics = useMemo(() => topicsOf(state.screens), [state.screens]);
  const shownTopic = topicOf(topics, shown?.id);
  /** Opens a screen from the steps, strip, sheet or finder: one in the inbox to answer, any other read-only. */
  const openScreen = (id: string) => {
    if (state.inbox.some((c) => c.id === id)) dispatch({ type: "view-screen", id });
    toPane({ type: "view", id: id === active?.id || state.inbox.some((c) => c.id === id) ? null : id });
  };
  const stepScreen = (d: -1 | 1) => {
    // From the empty pane, back goes to the last topic.
    const to = (shownTopic ? shownTopic.topic.number - 1 : topics.length) + d;
    if (to < 0 || to >= topics.length) return;
    openScreen(openTarget(topics[to]!, state.inbox).id);
  };
  /** The strip, the sheet and the finder: closed when a session starts, and in the app so both panes share them. */
  const { strip: stripOpen, sheet: sheetOpen, finder: finderOpen } = paneView;
  const showSheet = (open: boolean) => toPane({ type: "sheet", open });
  const toggleSheet = () => showSheet(!sheetOpen);
  const compareFrom = shown ? previousVersion(state.screens, shown) : null;
  const setComparing = (pair: { before: string; after: string } | null) => toPane({ type: "compare", pair });
  const openCompare = shown && compareFrom ? () => setComparing({ before: compareFrom.id, after: shown.id }) : undefined;
  const compareBefore = paneView.compare ? state.screens.find((s) => s.id === paneView.compare!.before) : undefined;
  const compareAfter = paneView.compare ? state.screens.find((s) => s.id === paneView.compare!.after) : undefined;
  const view = paneShown(paneView, { surfaces: state.surfaces.length > 0 && surfaceStore !== null, compare: Boolean(compareBefore && compareAfter), screen: Boolean(shown) });
  // The store check repeats paneShown's so TypeScript narrows surfaceStore where the pane renders.
  const showSurfaces = view === "surfaces" && surfaceStore !== null;
  const inCompare = view === "compare";
  const browse: ScreenBrowse = {
    topics,
    inbox: state.inbox,
    stripOpen,
    sheetOpen,
    finderOpen,
    onStrip: (open) => toPane({ type: "strip", open }),
    onSheet: showSheet,
    onFinder: (open) => toPane({ type: "finder", open }),
    onOpen: (id) => {
      openScreen(id);
      toPane({ type: "opened" });
    },
  };
  const nav: ScreenNav | undefined = shownTopic
    ? {
        index: shownTopic.topic.number,
        total: topics.length,
        onBack: shownTopic.topic.number > 1 ? () => stepScreen(-1) : undefined,
        onForward: shownTopic.topic.number < topics.length ? () => stepScreen(1) : undefined,
        browse,
      }
    : undefined;
  /** The screen view is up (not Live, Compare or the surfaces): the strip, sheet and finder keys work. */
  const screenView = view === "screen";

  // App shortcuts. Each overlay mounts an exclusive hotkey scope, which suspends these while it is open.
  const [showShortcuts, setShowShortcuts] = useState(false);
  const hotkeys = useAppHotkeys();
  // While Claude Code starts (or did not), the overlay covers the body: it is inert, and its keys wait too.
  const connecting = connectingState(state);
  const inApp = !state.handover && !connecting;
  const scrollChat = (top: boolean) => {
    const chat = chatRoot();
    chat?.scrollTo?.({ top: top ? 0 : chat.scrollHeight });
  };
  const resizeRail = (delta: number) => split.nudge(delta);
  useHotkey(hotkeys["chat.focus"], focusChat, { enabled: inApp && live && Boolean(state.threadId) });
  useHotkey(hotkeys["chat.stop"], () => send({ type: "interrupt" }), { enabled: inApp && state.busy });
  useHotkey(hotkeys["chat.top"], () => scrollChat(true), { enabled: inApp });
  useHotkey(hotkeys["chat.end"], () => scrollChat(false), { enabled: inApp });
  useHotkey(hotkeys["screen.send"], () => (liveOpen ? liveSend.current?.() : inCompare ? compareSend.current?.() : void sendScreen()), {
    enabled: inApp && live && (liveOpen || inCompare || Boolean(state.screen)),
  });
  useHotkey(hotkeys["screen.back"], () => stepScreen(-1), { enabled: inApp && state.screens.length > 0 });
  useHotkey(hotkeys["screen.forward"], () => stepScreen(1), { enabled: inApp && state.screens.length > 0 });
  useHotkey(hotkeys["screen.back.arrow"], () => stepScreen(-1), { enabled: inApp && state.screens.length > 0 });
  useHotkey(hotkeys["screen.forward.arrow"], () => stepScreen(1), { enabled: inApp && state.screens.length > 0 });
  useHotkey(hotkeys["layout.narrower"], () => resizeRail(-RAIL_HOTKEY_STEP), { enabled: inApp && !phone });
  useHotkey(hotkeys["layout.wider"], () => resizeRail(RAIL_HOTKEY_STEP), { enabled: inApp && !phone });
  useHotkey(hotkeys["layout.maximize"], () => setMaximized((m) => !m), { enabled: inApp && !phone });
  // Escape closes what is on top: a popup (the finder, the version fan) closes itself, then the sheet, then maximize.
  useHotkey(
    "Escape",
    (e) => {
      if (e.target instanceof Element && e.target.closest("[popover]")) return;
      if (sheetOpen && screenView) toPane({ type: "close-sheet" });
      else setMaximized(false);
    },
    { enabled: inApp && (maximized || (sheetOpen && screenView)), preventDefault: false },
  );
  useHotkey(hotkeys["app.back"], () => setConfirming(true), { enabled: !state.handover && !state.stopped });
  useHotkey(hotkeys["app.shortcuts"], () => setShowShortcuts(true));
  useHotkey(hotkeys["field.leave"], () => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) el.blur();
  });

  /**
   * A key pressed while the screen frame has focus. Screens are untrusted pages, so only view hotkeys
   * act on it: never Send, Stop, the composer or Back to CLI. The frame never passes Ctrl or Cmd keys.
   */
  const onFrameKey = (e: KeyboardEvent) => {
    if (!inApp || showShortcuts || confirming) return;
    if (e.key === "Escape") return void (maximized && setMaximized(false));
    const views: [AppHotkey, () => void, boolean][] = [
      [hotkeys["layout.maximize"], () => setMaximized((m) => !m), !phone],
      [hotkeys["screen.back"], () => stepScreen(-1), state.screens.length > 0],
      [hotkeys["screen.forward"], () => stepScreen(1), state.screens.length > 0],
      [hotkeys["screen.back.arrow"], () => stepScreen(-1), state.screens.length > 0],
      [hotkeys["screen.forward.arrow"], () => stepScreen(1), state.screens.length > 0],
      [hotkeys["app.shortcuts"], () => setShowShortcuts(true), true],
    ];
    // The pane's own keys: Live on and off, from the screen frame or the live frame alike; the inbox list.
    if (matchesKeyboardEvent(e, LIVE_KEY)) return setLiveOpen("toggle");
    if (state.inbox.length >= 2 && !liveOpen && matchesKeyboardEvent(e, INBOX_KEY)) return setInboxOpen((o) => !o);
    if (screenView && matchesKeyboardEvent(e, SHEET_KEY)) return toggleSheet();
    for (const [h, run, on] of views) {
      // Sequences (G G) are left out: a chord at a time is all the frame passes.
      if (on && typeof h.hotkey === "string" && matchesKeyboardEvent(e, h.hotkey)) return run();
    }
  };

  const badge = badgeOf(state.stopped, state.auth);
  const exportNote = state.exported?.error ? `Export failed: ${state.exported.error}` : state.exported?.path ? `Downloaded; also saved at ${state.exported.path}` : undefined;
  const moreMenu = (className: string) => (
    <MoreMenu
      className={className}
      settings={state.settings && state.threadId ? state.settings : null}
      currentModel={state.usage.model}
      disabled={!live || !state.connected}
      send={send}
      onExport={exportSession}
      exporting={state.exported?.pending}
      exportNote={exportNote}
      onHistory={state.threadId ? openHistory : undefined}
      onShortcuts={() => setShowShortcuts(true)}
    />
  );
  const statusTitle = [badge.text, state.usage.model, state.usage.context ? `ctx ${state.usage.context.percent}%` : null].filter(Boolean).join(" · ");
  const strip = (
    <RailStrip
      drawerOpen={!maximized}
      onToggleDrawer={() => setMaximized((m) => !m)}
      unread={unread}
      badge={badge}
      stopped={state.stopped}
      statusTitle={statusTitle}
      menu={moreMenu("strip-btn strip-more")}
      backPressed={confirming}
      backDisabled={state.stopped}
      returnTo={state.context?.returnTo}
      onBack={() => setConfirming(true)}
    />
  );
  const drawerHeader = phone ? undefined : (
    <DrawerHeader
      cwd={state.context?.cwd ?? ""}
      badge={badge}
      model={state.usage.model}
      usage={state.threadId ? state.usage : undefined}
      menu={moreMenu("btn-ghost drawer-more")}
      backPressed={confirming}
      backDisabled={state.stopped}
      returnTo={state.context?.returnTo}
      onBack={() => setConfirming(true)}
    />
  );
  const contractChip = state.contract ? <ContractChip contract={state.contract} onSave={(screen) => send({ type: "save-decision", screen })} /> : undefined;
  // Across the top of the stage: the connection lost, the session stopped, or not on a subscription.
  const bannerText = connecting
    ? null
    : state.stopped
      ? badge.text
      : !state.connected
        ? state.unreachable
          ? "Reconnecting… Can't reach vc. If it stopped, run vc again and open the link it prints."
          : "Reconnecting…"
        : state.auth === "failed"
          ? badge.text
          : null;
  const banner = bannerText ? (
    <div className="stage-banner" role="status">
      ✗ {bannerText}
    </div>
  ) : undefined;
  const latest =
    maximized && !latestHidden && chatInfo.latest ? (
      <aside className="latest-line" aria-label="Claude's last reply">
        <div className="latest-who">
          <span>{state.busy ? "Claude · working…" : state.screen && nav ? `Claude · waiting on screen ${pad(nav.index)}` : "Claude"}</span>
          <button className="latest-x" aria-label="Hide until the next turn" onClick={() => setLatestHidden(true)}>
            ✕
          </button>
        </div>
        <p className="latest-text">{chatInfo.latest.replace(/[*`]/g, "")}</p>
        <button className="latest-open" onClick={() => setMaximized(false)}>
          Open chat ›
        </button>
      </aside>
    ) : undefined;

  return (
    <div className="app">
      {phone ? (
        <PhoneBar
          tab={tab}
          onTab={setTab}
          screenAt={previewed || !nav ? undefined : { index: nav.index, total: nav.total }}
          contextPercent={state.threadId ? (state.usage.context?.percent ?? null) : null}
          connected={state.connected}
          unreachable={state.unreachable}
          stopped={state.stopped}
          full={!state.handover && !connecting}
          badge={badgeOf(state.stopped, state.auth)}
          contract={state.contract ? contractLine(state.contract) : undefined}
          model={state.settings && state.threadId ? modelLabel(state.settings) : undefined}
          usage={state.threadId ? usageLine(state.usage) : undefined}
          onExport={exportSession}
          exporting={state.exported?.pending}
          onHistory={state.threadId ? openHistory : undefined}
          onBack={state.handover ? undefined : () => setConfirming(true)}
          backDisabled={state.stopped}
          returnTo={state.context?.returnTo}
        />
      ) : state.handover ? (
      <TopBar
        context={contextLine(state.context, state.handover)}
        auth={state.auth}
        stopped={state.stopped}
        handedOver={Boolean(state.handover)}
        starting={Boolean(connecting)}
        connected={state.connected}
        unreachable={state.unreachable}
        backPressed={confirming}
        returnTo={state.context?.returnTo}
        onBack={() => setConfirming(true)}
        onShortcuts={() => setShowShortcuts(true)}
        onHistory={state.threadId ? openHistory : undefined}
        onExport={exportSession}
        exporting={state.exported?.pending}
        exportNote={state.exported?.error ? `Export failed: ${state.exported.error}` : state.exported?.path ? `Downloaded; also saved at ${state.exported.path}` : undefined}
        usage={state.threadId ? state.usage : undefined}
        alerts={<AlertsToggle />}
        contract={state.contract ? <ContractChip contract={state.contract} onSave={(screen) => send({ type: "save-decision", screen })} /> : undefined}
        sessionMenu={
          state.settings && state.threadId ? (
            <SessionMenu settings={state.settings} currentModel={state.usage.model} disabled={!live || !state.connected} send={send} />
          ) : undefined
        }
      />
      ) : null}
      {state.handover ? (
        <HandoverPage handover={state.handover} />
      ) : (
        // inert: no clicks, focus or keys reach the chat, the composer or the pane until Claude Code is ready.
        <BodyLayout
          phone={phone}
          tab={tab}
          split={split}
          maximized={maximized}
          inert={Boolean(connecting)}
          strip={strip}
          banner={banner}
          latest={latest}
          rail={
              state.threadId ? (
                <Rail
                  key={state.threadId}
                  threadId={state.threadId}
                  chatConn={chatConn}
                  state={state}
                  draft={draft}
                  setDraft={setDraft}
                  live={live}
                  send={send}
                  sendScreen={sendScreen}
                  attachments={attachments}
                  focusSignal={focusSignal}
                  header={drawerHeader}
                  onChatInfo={setChatInfo}
                />
              ) : (
                <div className="rail">
                  {drawerHeader}
                  <div className="chat" />
                  <Composer disabled value="" onChange={() => {}} onSend={() => {}} />
                </div>
              )
            }
          >
          <HotkeysProvider scope="pane">
            <PaneHotkeys
              enabled={inApp && !state.stopped}
              onLive={() => setLiveOpen("toggle")}
              onAccept={state.screen && live && !liveOpen && !inCompare && !previewed ? () => void acceptScreen() : undefined}
              onInbox={state.inbox.length >= 2 && !liveOpen && !inCompare && !previewed ? () => setInboxOpen((o) => !o) : undefined}
              onSheet={screenView && nav ? toggleSheet : undefined}
              onFinder={screenView && nav ? () => toPane({ type: "finder", open: "toggle" }) : undefined}
            />
          </HotkeysProvider>
          {active && (
            // The same element for a waiting and a sent screen, so the frame stays loaded after Send.
            // Hidden, not unmounted, while an earlier screen is previewed: the picks so far survive.
            <ScreenPane
              ref={pane}
              screen={active}
              sent={state.screen ? null : { busy: state.busy }}
              disabled={!live}
              onSend={() => void sendScreen()}
              onEvent={onScreenEvent}
              onSelection={onScreenSelection}
              nav={previewed ? undefined : nav}
              hidden={previewed !== null || inCompare || liveOpen || showSurfaces}
              onCompare={openCompare}
              onLive={() => setLiveOpen(true)}
              onSurfaces={openSurfaces}
              onMaximize={toggleMax}
              onFrameKey={onFrameKey}
              maximized={maximized}
              contract={contractChip}
              offline={!state.connected}
              draftKey={state.screen?.id === active.id && state.threadId ? screenDraftKey(state.threadId, active.file) : undefined}
              onAccept={state.screen ? () => void acceptScreen() : undefined}
              inbox={
                state.inbox.length >= 2 ? (
                  <InboxButton items={inboxItems} current={state.screen?.id ?? null} open={inboxOpen} onToggle={setInboxOpen} onPick={(id) => dispatch({ type: "view-screen", id })} />
                ) : undefined
              }
            />
          )}
          {inCompare && (
            <ComparePane
              screens={state.screens}
              before={compareBefore!}
              after={compareAfter!}
              onChange={(before, after) => setComparing({ before, after })}
              onExit={() => setComparing(null)}
              diff={state.diffs[diffKey(compareBefore!.id, compareAfter!.id)]}
              onDiff={(width) => {
                dispatch({ type: "diff-requested", before: compareBefore!.id, after: compareAfter!.id });
                send({ type: "diff-screens", before: compareBefore!.id, after: compareAfter!.id, width });
              }}
              exitLabel={previewed ? "Back to the earlier screen" : active ? "Back to the current screen" : "Close"}
              onSend={(result, note) => sendCompare(compareBefore!.id, compareAfter!.id, result, note)}
              sentSignal={state.compareSent}
              disabled={!live || !state.connected}
              sendRef={compareSend}
            />
          )}
          {liveOpen && (
            <LivePane
              live={state.live}
              onOpen={(url) => send({ type: "open-live", url })}
              onCloseApp={() => send({ type: "close-live" })}
              onExit={() => setLiveOpen(false)}
              exitLabel={previewed ? "Back to the earlier screen" : active ? "Back to the current screen" : "Close"}
              onSend={sendLive}
              sentSignal={state.liveSent}
              disabled={!live || !state.connected}
              sendRef={liveSend}
              onFrameKey={onFrameKey}
              onMaximize={toggleMax}
              maximized={maximized}
              onWhy={state.connected ? (pick, load, source) => send({ type: "live-why", pick, load, ...(source ? { source } : {}) }) : undefined}
              why={state.liveWhy}
              onOpenRecord={openRecord}
            />
          )}
          {showSurfaces && (
            <Suspense fallback={<div className="pane" />}>
              <SurfacePane
                store={surfaceStore}
                surfaces={state.surfaces}
                current={surfacePick}
                onPick={(id) => toPane({ type: "surface-pick", id })}
                onClose={(id) => send({ type: "close-surface", id })}
                onExit={() => toPane({ type: "surfaces", open: false })}
                exitLabel={previewed ? "Back to the earlier screen" : active ? "Back to the current screen" : "Hide"}
                sent={state.surfaceSent}
                disabled={!live || !state.connected}
                onMaximize={toggleMax}
                maximized={maximized}
              />
            </Suspense>
          )}
          {previewed && !inCompare && !liveOpen && !showSurfaces && (
            <ScreenPane
              key={previewed.id}
              onCompare={openCompare}
              onLive={() => setLiveOpen(true)}
              onMaximize={toggleMax}
              onFrameKey={onFrameKey}
              maximized={maximized}
              screen={previewed}
              contract={contractChip}
              disabled
              onSend={() => {}}
              onEvent={() => {}}
              onSelection={onScreenSelection}
              nav={nav}
              preview={{ onExit: () => toPane({ type: "view", id: null }), exitLabel: active ? "Back to the current screen" : "Close" }}
            />
          )}
          {!active && !previewed && !liveOpen && !showSurfaces && (
            <div className="pane">
              {!phone && (
                <div className="pane-h pane-toolbar">
                  <span className="pane-title">No screen yet</span>
                  <span className="row pane-actions tools">
                    {!state.stopped && (
                      <button className="mode-off" title="Your running app, to use and leave notes on" onClick={() => setLiveOpen(true)}>
                        ● Live
                        <Kbd hotkey={LIVE_KEY} />
                      </button>
                    )}
                  </span>
                  {contractChip}
                </div>
              )}
              <div className="pane-empty">
                {state.stopped ? "This session has stopped." : "Screens Claude shows appear here."}
                {!state.stopped && state.screens.length === 0 && <span className="first-visit">Pick, comment or draw on them, then Send. Claude builds from what you send.</span>}
                {state.stopped && state.resumable && (
                  <div className="resume-actions">
                    <button className="btn-blue" onClick={() => send({ type: "resume-session" })}>
                      Resume session
                    </button>
                    <button className="btn-ghost step-back" onClick={() => send({ type: "new-session" })}>
                      New session
                    </button>
                  </div>
                )}
                {state.screens.length > 0 && (
                  <button className="btn-ghost step-back" onClick={() => stepScreen(-1)}>
                    ‹ Step back to the last screen
                  </button>
                )}
                {!state.stopped && (
                  <button className="btn-ghost step-back" title="Use your running app here and leave notes on it" onClick={() => setLiveOpen(true)}>
                    ● Open your app live
                    <Kbd hotkey={LIVE_KEY} />
                  </button>
                )}
                {openSurfaces && (
                  <button className="btn-ghost step-back" title="The surfaces Claude showed (experimental)" onClick={openSurfaces}>
                    ◧ Surfaces ({state.surfaces.length})
                  </button>
                )}
              </div>
            </div>
          )}
        </BodyLayout>
      )}
      {connecting && (
        <ConnectingOverlay
          state={connecting}
          context={contextLine(state.context, state.handover)}
          connected={state.hellos > 0}
          error={state.authError}
          sessionKey={state.threadId}
          returnTo={state.context?.returnTo}
          onBack={() => setConfirming(true)}
        />
      )}
      {quote && !state.handover && <QuoteButton at={quote} onQuote={insertQuote} onDismiss={dismissQuote} />}
      {confirming && !state.handover && (
        <BackToCliDialog
          cards={state.cards}
          screenFile={state.screen?.file ?? null}
          returnTo={state.context?.returnTo}
          onStay={() => setConfirming(false)}
          onGo={() => void goBack()}
        />
      )}
      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
      {historyOpen && !state.handover && (
        <HistoryPanel
          sessions={state.sessions?.list ?? null}
          current={state.sessions?.current ?? state.context?.sessionId ?? null}
          currentCwd={state.context?.cwd ?? null}
          preview={state.preview}
          previewError={state.previewRequest?.error ? { sessionId: state.previewRequest.sessionId, message: state.previewRequest.error } : null}
          matches={state.sessionMatches}
          onPreview={(sessionId) => {
            dispatch({ type: "preview-requested", sessionId });
            send({ type: "preview-session", sessionId });
          }}
          onSearch={(query) => send({ type: "search-sessions", query })}
          onContinue={(sessionId) => send({ type: "switch-session", sessionId })}
          onNew={() => send({ type: "new-session" })}
          onClose={() => setHistoryOpen(false)}
          records={state.records}
          record={state.record}
          onListRecords={() => send({ type: "list-records" })}
          onOpenRecord={(id) => send({ type: "open-record", id })}
          openRecord={historyRecord}
        />
      )}
      <ToastRegion toaster={toaster} side="bottom" align="end" aria-label="Notifications">
        {(item) => (
          <Toast>
            <ToastTitle />
            {item.action && <ToastAction data-variant="solid" />}
            {item.type === "error" && <ToastClose aria-label="Dismiss" />}
          </Toast>
        )}
      </ToastRegion>
    </div>
  );
}

/**
 * The pane's own keys, in its hotkey scope (not app hotkeys): L shows or hides the Live pane, I the inbox
 * list; in the screen view S grows the strip into the sheet and back, and G S opens the Go to finder.
 */
function PaneHotkeys(props: { enabled: boolean; onLive: () => void; onInbox?: () => void; onAccept?: () => void; onSheet?: () => void; onFinder?: () => void }) {
  const { enabled, onLive, onInbox, onAccept, onSheet, onFinder } = props;
  useHotkey(LIVE_KEY, onLive, { enabled });
  // Accept recommended asks the frame first: a screen that offers none ignores it.
  useHotkey(ACCEPT_KEY, () => onAccept?.(), { enabled: enabled && Boolean(onAccept) });
  useHotkey(INBOX_KEY, () => onInbox?.(), { enabled: enabled && Boolean(onInbox) });
  useHotkey(SHEET_KEY, () => onSheet?.(), { enabled: enabled && Boolean(onSheet) });
  useHotkey(FINDER_KEY, () => onFinder?.(), { enabled: enabled && Boolean(onFinder), timeout: FINDER_TIMEOUT });
  return null;
}

/** Hands `text` to the browser as a file download. */
function downloadFile(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
