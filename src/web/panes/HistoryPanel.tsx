import type { UIMessage } from "@tanstack/ai";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useEffect, useMemo, useState } from "react";
import type { SessionSummary } from "../../shared/protocol";
import { ChatItem } from "../chat/components";
import { OverlayScope } from "../chrome/hotkeys";

export type HistoryProps = {
  sessions: SessionSummary[] | null;
  /** The session this app is in, so it is marked and cannot be continued again. */
  current: string | null;
  currentCwd: string | null;
  preview: { sessionId: string; cwd: string; messages: unknown[] } | null;
  onPreview: (sessionId: string) => void;
  onContinue: (sessionId: string) => void;
  onNew: () => void;
  onClose: () => void;
};

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(ms).toLocaleDateString();
}

const folderName = (cwd: string) => cwd.split("/").filter(Boolean).at(-1) ?? cwd;

/** Sessions grouped by folder: the current folder first, then by most recent activity. */
export function groupByFolder(sessions: SessionSummary[], currentCwd: string | null): [string, SessionSummary[]][] {
  const groups = new Map<string, SessionSummary[]>();
  for (const s of sessions) groups.set(s.cwd, [...(groups.get(s.cwd) ?? []), s]);
  return [...groups.entries()].sort(([a, as], [b, bs]) =>
    a === currentCwd ? -1 : b === currentCwd ? 1 : (bs[0]?.lastModified ?? 0) - (as[0]?.lastModified ?? 0),
  );
}

/** Past sessions across projects: search, a read-only preview, and Continue here (as a fork). */
export function HistoryPanel(props: HistoryProps) {
  return (
    <OverlayScope scope="history">
      <HistoryBody {...props} />
    </OverlayScope>
  );
}

function HistoryBody(props: HistoryProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  useHotkey("Escape", props.onClose);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (props.sessions ?? []).filter((s) => !q || s.title.toLowerCase().includes(q) || s.cwd.toLowerCase().includes(q) || (s.gitBranch ?? "").toLowerCase().includes(q));
    return groupByFolder(list, props.currentCwd);
  }, [props.sessions, props.currentCwd, query]);

  const pick = (id: string) => {
    setSelected(id);
    props.onPreview(id);
  };
  const chosen = props.sessions?.find((s) => s.sessionId === selected) ?? null;
  const preview = props.preview?.sessionId === selected ? props.preview : null;
  // An error toast (lock taken, folder gone) ends the wait; a successful switch closes the panel.
  useEffect(() => setSwitching(false), [props.sessions, props.preview]);

  return (
    <div className="history" role="dialog" aria-modal="true" aria-label="Session history">
      <div className="history-list">
        <div className="history-head">
          <input className="history-search" autoFocus placeholder="Search sessions, folders, branches…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn-ghost" onClick={props.onClose} aria-label="Close history">
            ✕
          </button>
        </div>
        <button className="history-new" onClick={props.onNew}>
          ＋ New session{props.currentCwd ? ` in ${folderName(props.currentCwd)}` : ""}
        </button>
        {props.sessions === null && <div className="history-empty">Loading sessions…</div>}
        {props.sessions !== null && groups.length === 0 && <div className="history-empty">No sessions match.</div>}
        {groups.map(([cwd, list]) => (
          <section key={cwd} className="history-group">
            <h5 title={cwd}>
              {folderName(cwd)} <span>{cwd}</span>
            </h5>
            {list.map((s) => (
              <button
                key={s.sessionId}
                className={s.sessionId === selected ? "history-item selected" : "history-item"}
                onClick={() => pick(s.sessionId)}
                aria-current={s.sessionId === props.current ? "true" : undefined}
              >
                <span className="history-title">{s.title}</span>
                <span className="history-meta">
                  {ago(s.lastModified)}
                  {s.gitBranch && ` · ${s.gitBranch}`}
                  {s.sessionId === props.current && <b> · this session</b>}
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
      <div className="history-preview">
        {!chosen ? (
          <div className="history-empty">Pick a session to read it here. Nothing starts until you press Continue here.</div>
        ) : (
          <>
            <div className="history-preview-head">
              <div>
                <div className="history-preview-title">{chosen.title}</div>
                <div className="history-meta">
                  {chosen.cwd} · {ago(chosen.lastModified)}
                  {chosen.gitBranch && ` · ${chosen.gitBranch}`}
                </div>
              </div>
              <button
                className="btn-blue"
                disabled={chosen.sessionId === props.current || switching}
                onClick={() => {
                  setSwitching(true);
                  props.onContinue(chosen.sessionId);
                }}
              >
                {switching ? "Switching…" : "Continue here"}
              </button>
            </div>
            <div className="history-note">
              Continues a copy of this session in {folderName(chosen.cwd)}. The original stays as it was, and the conversation you are in now stops; you can open it again from here.
            </div>
            <div className="chat history-chat">
              {preview === null ? (
                <div className="history-empty">Loading conversation…</div>
              ) : preview.messages.length === 0 ? (
                <div className="history-empty">This session has no messages to show.</div>
              ) : (
                (preview.messages as UIMessage[]).map((m) => <ChatItem key={m.id} message={m} />)
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
