import { useChat } from "@tanstack/ai-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Card, ClientMsg, QuestionCard } from "../../server/protocol";
import {
  ApprovalCardView,
  BackToCliDialog,
  ChatItem,
  Composer,
  HandoverPage,
  QuestionStub,
  TopBar,
  TrustCardView,
} from "./components";
import { ChatConnection } from "./chat-connection";
import { Connection } from "./connection";
import { QuestionPane } from "./QuestionPane";
import { ScreenPane, type ScreenPaneHandle } from "./ScreenPane";
import { contextLine, initialState, reduce, type State } from "./state";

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
}) {
  const { state, send } = props;
  const { messages, sendMessage } = useChat({ connection: props.chatConn, threadId: props.threadId, live: true });
  const chatEnd = useRef<HTMLDivElement>(null);

  // Braces matter: Chromium's scrollIntoView returns a Promise, and an effect's return value is its cleanup.
  useEffect(() => {
    chatEnd.current?.scrollIntoView?.({ block: "end" });
  }, [messages, state.cards.length]);

  const onComposerSend = (text: string) => {
    if (state.screen) return void props.sendScreen();
    void sendMessage(text);
    props.setDraft("");
  };

  return (
    <div className="rail">
      <div className="chat" aria-live="polite">
        {messages.map((m) => (
          <ChatItem key={m.id} message={m} />
        ))}
        {state.cards.map((card: Card) =>
          card.kind === "approval" ? (
            <ApprovalCardView key={card.id} card={card} onAnswer={(answer) => send({ type: "answer", id: card.id, answer })} />
          ) : card.kind === "trust" ? (
            <TrustCardView key={card.id} card={card} onAnswer={(trusted) => send({ type: "answer", id: card.id, answer: { trusted } })} />
          ) : (
            <QuestionStub key={card.id} count={card.questions.length} />
          ),
        )}
        {state.busy && !state.cards.length && !state.screen && <div className="working">Claude is working…</div>}
        <div ref={chatEnd} />
      </div>
      <Composer disabled={!props.live} value={props.draft} onChange={props.setDraft} onSend={onComposerSend} />
    </div>
  );
}

export function App({ connect = true }: { connect?: boolean }) {
  const [state, dispatch] = useReducer(reduce, initialState);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState(false);
  const conn = useRef<Connection | null>(null);
  const pane = useRef<ScreenPaneHandle>(null);
  const chatConn = useMemo(() => new ChatConnection((m) => conn.current?.send(m)), []);

  useEffect(() => {
    if (!connect) return;
    const c = new Connection(
      (m) => {
        dispatch(m);
        // useChat applies the transcript and the live chunks; a hello is a fresh snapshot of the transcript.
        if (m.type === "hello") chatConn.push({ type: "MESSAGES_SNAPSHOT", messages: m.messages, timestamp: Date.now() });
        else if (m.type === "agui") chatConn.push(m.chunk);
      },
      (connected) => dispatch({ type: "connected", connected }),
    );
    conn.current = c;
    c.open();
    return () => c.close();
  }, [connect, chatConn]);

  useEffect(() => {
    if (!state.error) return;
    const t = setTimeout(() => dispatch({ type: "dismiss-error" }), 6000);
    return () => clearTimeout(t);
  }, [state.error]);

  const send = useCallback((m: ClientMsg) => conn.current?.send(m), []);
  const onScreenEvent = useCallback((event: unknown) => {
    if (state.screen) send({ type: "screen-event", id: state.screen.id, event });
  }, [send, state.screen]);

  /** Send to Claude: the frame's picks plus the composer text as the message. */
  const sendScreen = async () => {
    const screen = state.screen;
    if (!screen || !pane.current) return;
    const picks = await pane.current.collect();
    send({ type: "screen-submit", id: screen.id, result: { ...picks, message: draft.trim() } });
    setDraft("");
  };

  const goBack = async () => {
    setConfirming(false);
    if (state.screen && pane.current) {
      const picks = await pane.current.collect();
      send({ type: "screen-event", id: state.screen.id, event: { type: "left-for-cli", ...picks } });
    }
    send({ type: "back-to-cli" });
  };

  const question = state.cards.find((c): c is QuestionCard => c.kind === "question");
  const live = !state.stopped && state.auth !== "failed";

  return (
    <div className="app">
      <TopBar
        context={contextLine(state.context, state.handover)}
        auth={state.auth}
        stopped={state.stopped}
        handedOver={Boolean(state.handover)}
        connected={state.connected}
        backPressed={confirming}
        onBack={() => setConfirming(true)}
      />
      {state.handover ? (
        <HandoverPage handover={state.handover} />
      ) : (
        <div className="body">
          {state.threadId ? (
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
            />
          ) : (
            <div className="rail">
              <div className="chat" />
              <Composer disabled value="" onChange={() => {}} onSend={() => {}} />
            </div>
          )}
          {question ? (
            <QuestionPane key={question.id} card={question} onAnswer={(answer) => send({ type: "answer", id: question.id, answer })} />
          ) : state.screen ? (
            <ScreenPane ref={pane} screen={state.screen} disabled={!live} onSend={() => void sendScreen()} onEvent={onScreenEvent} />
          ) : (
            <div className="pane">
              <div className="pane-empty">
                {state.stopped ? "This session has stopped." : "Screens Claude shows appear here."}
              </div>
            </div>
          )}
        </div>
      )}
      {confirming && !state.handover && (
        <BackToCliDialog cards={state.cards} screenFile={state.screen?.file ?? null} onStay={() => setConfirming(false)} onGo={() => void goBack()} />
      )}
      {state.error && (
        <div className="error-toast" role="alert" onClick={() => dispatch({ type: "dismiss-error" })}>
          {state.error}
        </div>
      )}
    </div>
  );
}
