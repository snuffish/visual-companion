import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { ClientMsg, QuestionCard } from "../../server/protocol";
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
import { Connection } from "./connection";
import { QuestionPane } from "./QuestionPane";
import { ScreenPane, type ScreenPaneHandle } from "./ScreenPane";
import { contextLine, initialState, reduce } from "./state";

export function App({ connect = true }: { connect?: boolean }) {
  const [state, dispatch] = useReducer(reduce, initialState);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState(false);
  const conn = useRef<Connection | null>(null);
  const pane = useRef<ScreenPaneHandle>(null);
  const chatEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!connect) return;
    const c = new Connection(dispatch, (connected) => dispatch({ type: "connected", connected }));
    conn.current = c;
    c.open();
    return () => c.close();
  }, [connect]);

  // Braces matter: Chromium's scrollIntoView returns a Promise, and an effect's return value is its cleanup.
  useEffect(() => {
    chatEnd.current?.scrollIntoView?.({ block: "end" });
  }, [state.chat.length, state.cards.length]);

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

  const onComposerSend = (text: string) => {
    if (state.screen) return void sendScreen();
    send({ type: "send", text });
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
          <div className="rail">
            <div className="chat" aria-live="polite">
              {state.chat.map((entry, i) => (
                <ChatItem key={i} entry={entry} />
              ))}
              {state.cards.map((card) =>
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
            <Composer disabled={!live} value={draft} onChange={setDraft} onSend={onComposerSend} />
          </div>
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
