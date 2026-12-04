import type { UIMessage } from "@tanstack/ai";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SEARCH_MIN, type SessionMatch, type SessionSummary } from "../../shared/protocol";
import { ChatItem } from "../chat/ChatItem";
import { Kbd, OverlayScope } from "../chrome/Hotkeys";

export type HistoryProps = {
  sessions: SessionSummary[] | null;
  /** The session this app is in, so it is marked and cannot be continued again. */
  current: string | null;
  currentCwd: string | null;
  preview: { sessionId: string; cwd: string; messages: unknown[] } | null;
  /** The last conversation search answered; it counts only while its query is the one in the box. */
  matches: { query: string; matches: SessionMatch[] } | null;
  onPreview: (sessionId: string) => void;
  /** Asks the server which listed sessions' conversations mention the words. */
  onSearch: (query: string) => void;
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

/** Marks a session that showed screens; Continue here brings them back. Nothing for a session with none. */
function ScreensBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = count === 1 ? "1 screen" : `${count} screens`;
  return (
    <span className="history-screens" title={`${label}: Continue here brings them back`} aria-label={label}>
      ▣ {count}
    </span>
  );
}

/** Waits this long after the last keystroke before asking the server to search the conversations. */
const SEARCH_DEBOUNCE_MS = 250;

/** Sessions whose title, folder or branch has the words, or whose conversation does (`snippets`). */
export function filterSessions(sessions: SessionSummary[], query: string, snippets: Map<string, string>): SessionSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return sessions;
  return sessions.filter((s) => s.title.toLowerCase().includes(q) || s.cwd.toLowerCase().includes(q) || (s.gitBranch ?? "").toLowerCase().includes(q) || snippets.has(s.sessionId));
}

function HistoryBody(props: HistoryProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const searchBox = useRef<HTMLInputElement>(null);
  const chatBox = useRef<HTMLDivElement>(null);
  useHotkey("Escape", props.onClose);
  useHotkey("/", () => searchBox.current?.focus());

  const q = query.trim();
  const searchesContent = q.length >= SEARCH_MIN;
  const { onSearch } = props;
  useEffect(() => {
    if (!searchesContent) return;
    const t = setTimeout(() => onSearch(q), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q, searchesContent, onSearch]);
  // Only the answer for the words in the box counts; an older one is still on its way or stale.
  const answered = searchesContent && props.matches?.query === q;
  const snippets = useMemo(() => new Map(answered ? props.matches!.matches.map((m) => [m.sessionId, m.snippet]) : []), [answered, props.matches]);

  const groups = useMemo(() => groupByFolder(filterSessions(props.sessions ?? [], q, snippets), props.currentCwd), [props.sessions, props.currentCwd, q, snippets]);

  const pick = (id: string) => {
    setSelected(id);
    props.onPreview(id);
  };
  const chosen = props.sessions?.find((s) => s.sessionId === selected) ?? null;
  const preview = props.preview?.sessionId === selected ? props.preview : null;
  // An error toast (lock taken, folder gone) ends the wait; a successful switch closes the panel.
  useEffect(() => setSwitching(false), [props.sessions, props.preview]);
  // A loaded conversation opens at its end, where the session left off.
  useLayoutEffect(() => {
    const box = chatBox.current;
    if (box && preview) box.scrollTop = box.scrollHeight;
  }, [preview]);

  const canContinue = chosen !== null && chosen.sessionId !== props.current && !switching;
  const continueChosen = () => {
    if (!canContinue) return;
    setSwitching(true);
    props.onContinue(chosen.sessionId);
  };

  // A search shows every match, collapsed group or not.
  const isOpen = (cwd: string) => Boolean(q) || !collapsed.has(cwd);
  const visible = groups.flatMap(([cwd, list]) => (isOpen(cwd) ? list.map((s) => s.sessionId) : []));
  // Up and Down pick the previous or next listed session, also while typing in the search box. Focus stays
  // where it is, unless it is on a session, which it then follows.
  const step = (by: 1 | -1) => {
    if (visible.length === 0) return;
    const at = selected === null ? -1 : visible.indexOf(selected);
    const next = visible[at < 0 ? (by > 0 ? 0 : visible.length - 1) : Math.min(visible.length - 1, Math.max(0, at + by))]!;
    if (next !== selected) pick(next);
    const item = document.querySelector<HTMLElement>(`.history-item[data-session-id="${next}"]`);
    item?.scrollIntoView?.({ block: "nearest" });
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".history-item")) item?.focus();
  };
  useHotkey("ArrowDown", () => step(1), { ignoreInputs: false });
  useHotkey("ArrowUp", () => step(-1), { ignoreInputs: false });

  // Enter on the picked session continues it; on another session it picks that one. In the search box it
  // moves to the picked session (or picks the first), so a switch always takes a second, deliberate Enter.
  // Other buttons keep their own Enter.
  useHotkey(
    "Enter",
    () => {
      const el = document.activeElement;
      if (el === searchBox.current) {
        const id = selected !== null && visible.includes(selected) ? selected : visible[0];
        if (id === undefined) return;
        if (id !== selected) pick(id);
        document.querySelector<HTMLElement>(`.history-item[data-session-id="${id}"]`)?.focus();
        return;
      }
      const item = el instanceof HTMLElement ? el.closest<HTMLElement>(".history-item") : null;
      if (item?.dataset.sessionId && item.dataset.sessionId !== selected) return pick(item.dataset.sessionId);
      if (el instanceof HTMLButtonElement && !item) return el.click();
      continueChosen();
    },
    { ignoreInputs: false },
  );

  const toggle = (cwd: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(cwd)) next.add(cwd);
      return next;
    });

  return (
    <div className="history" role="dialog" aria-modal="true" aria-label="Session history">
      <div className="history-list">
        <div className="history-head">
          <input
            ref={searchBox}
            className="history-search"
            autoFocus
            placeholder="Search sessions, folders, branches, conversations…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn-ghost" onClick={props.onClose} aria-label="Close history">
            ✕
            <Kbd hotkey="Escape" />
          </button>
        </div>
        <button className="history-new" onClick={props.onNew}>
          ＋ New session{props.currentCwd ? ` in ${folderName(props.currentCwd)}` : ""}
        </button>
        {props.sessions === null && <div className="history-empty">Loading sessions…</div>}
        {searchesContent && !answered && <div className="history-searching">Searching conversations…</div>}
        {props.sessions !== null && groups.length === 0 && (!searchesContent || answered) && <div className="history-empty">No sessions match.</div>}
        {groups.map(([cwd, list]) => {
          const open = isOpen(cwd);
          return (
            <section key={cwd} className="history-group">
              <h5 title={cwd}>
                <button className="history-group-toggle" aria-expanded={open} disabled={Boolean(q)} onClick={() => toggle(cwd)}>
                  <i aria-hidden="true">{open ? "▾" : "▸"}</i> {folderName(cwd)} <span>{cwd}</span>
                  {!open && <em>{list.length}</em>}
                </button>
              </h5>
              {open &&
                list.map((s) => (
                  <button
                    key={s.sessionId}
                    data-session-id={s.sessionId}
                    className={s.sessionId === selected ? "history-item selected" : "history-item"}
                    onClick={() => pick(s.sessionId)}
                    aria-current={s.sessionId === props.current ? "true" : undefined}
                  >
                    <span className="history-title-row">
                      <span className="history-title">{s.title}</span>
                      <ScreensBadge count={s.screens} />
                    </span>
                    <span className="history-meta">
                      {ago(s.lastModified)}
                      {s.gitBranch && ` · ${s.gitBranch}`}
                      {s.sessionId === props.current && <b> · this session</b>}
                    </span>
                    {snippets.has(s.sessionId) && <span className="history-snippet">{snippets.get(s.sessionId)}</span>}
                  </button>
                ))}
            </section>
          );
        })}
      </div>
      <div className="history-preview">
        {!chosen ? (
          <div className="history-empty">Pick a session to read it here. Nothing starts until you press Continue here.</div>
        ) : (
          <>
            <div className="history-preview-head">
              <div>
                <div className="history-title-row">
                  <div className="history-preview-title">{chosen.title}</div>
                  <ScreensBadge count={chosen.screens} />
                </div>
                <div className="history-meta">
                  {chosen.cwd} · {ago(chosen.lastModified)}
                  {chosen.gitBranch && ` · ${chosen.gitBranch}`}
                </div>
              </div>
              <button className="btn-blue" disabled={!canContinue} onClick={continueChosen}>
                {switching ? "Switching…" : "Continue here"}
                <Kbd hotkey="Enter" />
              </button>
            </div>
            <div className="history-note">
              Continues a copy of this session in {folderName(chosen.cwd)}. The original stays as it was, and the conversation you are in now stops; you can open it again from here.
            </div>
            <div className="chat history-chat" ref={chatBox}>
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
