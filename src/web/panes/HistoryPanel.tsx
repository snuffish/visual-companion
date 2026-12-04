import type { UIMessage } from "@tanstack/ai";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SEARCH_MIN, type RecordSummary, type SkillRecordSummary, type SessionMatch, type SessionSummary } from "../../shared/protocol";
import { ChatItem } from "../chat/ChatItem";
import { Kbd, OverlayScope } from "../chrome/Hotkeys";
import { DecisionsBody } from "./DecisionsTab";

export type HistoryProps = {
  sessions: SessionSummary[] | null;
  /** The session this app is in, so it is marked and cannot be continued again. */
  current: string | null;
  currentCwd: string | null;
  preview: { sessionId: string; cwd: string; messages: unknown[] } | null;
  /** Why the preview asked for last did not load, if it failed. */
  previewError?: { sessionId: string; message: string } | null;
  /** The last conversation search answered; it counts only while its query is the one in the box. */
  matches: { query: string; matches: SessionMatch[] } | null;
  onPreview: (sessionId: string) => void;
  /** Asks the server which listed sessions' conversations mention the words. */
  onSearch: (query: string) => void;
  onContinue: (sessionId: string) => void;
  onNew: () => void;
  onClose: () => void;
  /** The Decisions tab: the repository's decision records, and the one opened last. */
  records?: { root: string; list: RecordSummary[]; skills?: SkillRecordSummary[] } | null;
  record?: { id: string; md: string; mockupUrl: string | null } | null;
  onListRecords?: () => void;
  onOpenRecord?: (id: string) => void;
  /** Open on the Decisions tab with this record selected (the Live pane's "why" card). */
  openRecord?: string | null;
};

export type HistoryTab = "sessions" | "decisions";

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(ms).toLocaleDateString();
}

const folderName = (cwd: string) => cwd.split("/").filter(Boolean).at(-1) ?? cwd;

/** Sessions grouped by folder: the current folder first, then by most recent activity. Orders the folder menu. */
export function groupByFolder(sessions: SessionSummary[], currentCwd: string | null): [string, SessionSummary[]][] {
  const groups = new Map<string, SessionSummary[]>();
  for (const s of sessions) groups.set(s.cwd, [...(groups.get(s.cwd) ?? []), s]);
  return [...groups.entries()].sort(([a, as], [b, bs]) =>
    a === currentCwd ? -1 : b === currentCwd ? 1 : (bs[0]?.lastModified ?? 0) - (as[0]?.lastModified ?? 0),
  );
}

export const TODAY = "Today";
export const THIS_WEEK = "This week";
export const OLDER = "Older";

/** Sessions grouped by when they were last active: Today (since local midnight), This week (7 days), Older; newest first, empty groups left out. */
export function groupByTime(sessions: SessionSummary[], now = Date.now()): [string, SessionSummary[]][] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const weekAgo = now - 7 * 86_400_000;
  const groups = new Map<string, SessionSummary[]>([
    [TODAY, []],
    [THIS_WEEK, []],
    [OLDER, []],
  ]);
  for (const s of [...sessions].sort((a, b) => b.lastModified - a.lastModified)) {
    groups.get(s.lastModified >= midnight.getTime() ? TODAY : s.lastModified >= weekAgo ? THIS_WEEK : OLDER)!.push(s);
  }
  return [...groups.entries()].filter(([, list]) => list.length > 0);
}

/** The talk of a conversation: the user's messages and Claude's text, without tool calls, thinking or notices. */
export function talkOnly(messages: UIMessage[]): UIMessage[] {
  return messages.flatMap((m) => {
    if (m.role === "user") return [m];
    if (m.role !== "assistant") return [];
    const parts = m.parts.filter((p) => p.type === "text" && p.content.trim());
    return parts.length ? [{ ...m, parts }] : [];
  });
}

/** Past sessions across projects (search, a read-only preview, Fork and continue), and the repository's decision records. */
export function HistoryPanel(props: HistoryProps) {
  const [tab, setTab] = useState<HistoryTab>(props.openRecord ? "decisions" : "sessions");
  const { onListRecords } = props;
  const show = (t: HistoryTab) => {
    setTab(t);
    if (t === "decisions") onListRecords?.();
  };
  const tabs = (
    <div className="history-tabs" role="tablist" aria-label="History">
      <button role="tab" aria-selected={tab === "sessions"} onClick={() => show("sessions")}>
        Sessions
      </button>
      <button role="tab" aria-selected={tab === "decisions"} onClick={() => show("decisions")}>
        Decisions
      </button>
    </div>
  );
  return (
    <OverlayScope scope="history">
      {tab === "sessions" ? (
        <HistoryBody {...props} tabs={tabs} />
      ) : (
        <DecisionsBody records={props.records ?? null} record={props.record ?? null} onOpen={(id) => props.onOpenRecord?.(id)} onClose={props.onClose} tabs={tabs} initial={props.openRecord ?? undefined} />
      )}
    </OverlayScope>
  );
}

/** Marks a session that showed screens; Fork and continue brings them back. Nothing for a session with none. */
function ScreensBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = count === 1 ? "1 screen" : `${count} screens`;
  return (
    <span className="history-screens" title={`${label}: Fork and continue brings them back`} aria-label={label}>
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

const TALK_KEY = "vc.history.talkOnly";

/** Talk only or All in the preview, remembered in this browser; Talk only until changed. */
function useTalkOnly(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(TALK_KEY) !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(TALK_KEY, String(on));
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
  }, [on]);
  return [on, setOn];
}

type Row = { kind: "group"; key: string } | { kind: "session"; id: string; group: string };

const itemSelector = (id: string) => `.history-item[data-session-id="${id}"]`;
const groupSelector = (key: string) => `.history-group-toggle[data-group="${key}"]`;
/** Focus is on a session or a group header: arrow moves take it along. */
const focusInList = () => document.activeElement instanceof HTMLElement && Boolean(document.activeElement.closest(".history-item, .history-group-toggle"));

function HistoryBody(props: HistoryProps & { tabs?: ReactNode }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  /** The group header the arrow keys are on; null while they are on the selected session. */
  const [cursorGroup, setCursorGroup] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set([OLDER]));
  const [talk, setTalk] = useTalkOnly();
  /** Scroll to (and maybe focus) this element once it is rendered: a group may have to open first. */
  const [reveal, setReveal] = useState<{ selector: string; focus: boolean } | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const chatBox = useRef<HTMLDivElement>(null);

  const q = query.trim();
  // Esc clears a typed search first; with an empty box it closes.
  useHotkey("Escape", () => (query ? setQuery("") : props.onClose()), { ignoreInputs: false });
  useHotkey("/", () => searchBox.current?.focus());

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

  const folders = useMemo(() => groupByFolder(props.sessions ?? [], props.currentCwd).map(([cwd]) => cwd), [props.sessions, props.currentCwd]);
  const inFolder = useMemo(() => (props.sessions ?? []).filter((s) => folder === null || s.cwd === folder), [props.sessions, folder]);
  const groups = useMemo(() => groupByTime(filterSessions(inFolder, q, snippets)), [inFolder, q, snippets]);

  const pick = (id: string) => {
    setSelected(id);
    props.onPreview(id);
  };
  const chosen = props.sessions?.find((s) => s.sessionId === selected) ?? null;
  const preview = props.preview?.sessionId === selected ? props.preview : null;
  const previewError = props.previewError?.sessionId === selected ? props.previewError.message : null;
  // An error toast (lock taken, folder gone) ends the wait; a successful switch closes the panel.
  useEffect(() => setSwitching(false), [props.sessions, props.preview]);
  // A loaded conversation opens at its end, where the session left off.
  useLayoutEffect(() => {
    const box = chatBox.current;
    if (box && preview) box.scrollTop = box.scrollHeight;
  }, [preview, talk]);
  useLayoutEffect(() => {
    if (!reveal) return;
    const el = document.querySelector<HTMLElement>(reveal.selector);
    el?.scrollIntoView?.({ block: "nearest" });
    if (reveal.focus) el?.focus();
    setReveal(null);
  }, [reveal]);

  const canContinue = chosen !== null && chosen.sessionId !== props.current && !switching;
  const continueChosen = () => {
    if (!canContinue) return;
    setSwitching(true);
    props.onContinue(chosen.sessionId);
  };

  // A search shows every match, folded group or not.
  const isOpen = (key: string) => Boolean(q) || !collapsed.has(key);
  const setOpen = (key: string, open: boolean) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (open) next.delete(key);
      else next.add(key);
      return next;
    });
  const rows: Row[] = groups.flatMap(([key, list]) => [{ kind: "group", key } as Row, ...(isOpen(key) ? list.map((s): Row => ({ kind: "session", id: s.sessionId, group: key })) : [])]);
  const sessionRows = rows.filter((r): r is Extract<Row, { kind: "session" }> => r.kind === "session");

  const moveTo = (row: Row, focus = focusInList()) => {
    if (row.kind === "group") {
      setCursorGroup(row.key);
      setReveal({ selector: groupSelector(row.key), focus });
    } else {
      setCursorGroup(null);
      if (row.id !== selected) pick(row.id);
      setReveal({ selector: itemSelector(row.id), focus });
    }
  };
  // Up and Down walk group headers and sessions, also while typing in the search box. From nothing they
  // pick the first or last session. Focus stays where it is, unless it is in the list, which it then follows.
  const step = (by: 1 | -1) => {
    const at = cursorGroup !== null ? rows.findIndex((r) => r.kind === "group" && r.key === cursorGroup) : rows.findIndex((r) => r.kind === "session" && r.id === selected);
    if (at < 0) {
      const first = by > 0 ? sessionRows[0] : sessionRows.at(-1);
      if (first) moveTo(first);
      return;
    }
    moveTo(rows[Math.min(rows.length - 1, Math.max(0, at + by))]!);
  };
  useHotkey("ArrowDown", () => step(1), { ignoreInputs: false });
  useHotkey("ArrowUp", () => step(-1), { ignoreInputs: false });

  // Left folds: on a session, its group, and the arrows move to the header; on a header, that group.
  // Right unfolds a header and moves to its first session. While searching every group is open, and
  // the arrows move the caret in the search box instead.
  const fold = () => {
    if (cursorGroup !== null) return setOpen(cursorGroup, false);
    const row = sessionRows.find((r) => r.id === selected);
    if (!row) return;
    setOpen(row.group, false);
    moveTo({ kind: "group", key: row.group });
  };
  const unfold = () => {
    if (cursorGroup === null) return;
    setOpen(cursorGroup, true);
    const first = groups.find(([key]) => key === cursorGroup)?.[1][0];
    if (first) moveTo({ kind: "session", id: first.sessionId, group: cursorGroup });
  };
  useHotkey("ArrowLeft", fold, { ignoreInputs: false, enabled: !q });
  useHotkey("ArrowRight", unfold, { ignoreInputs: false, enabled: !q });

  // Enter on the picked session continues it; on another session it picks that one. In the search box it
  // moves to the picked session (or picks the first), so a switch always takes a second, deliberate Enter.
  // On a group header it folds or unfolds it. Other buttons keep their own Enter.
  useHotkey(
    "Enter",
    () => {
      const el = document.activeElement;
      if (el === searchBox.current) {
        const id = selected !== null && sessionRows.some((r) => r.id === selected) ? selected : sessionRows[0]?.id;
        if (id === undefined) return;
        setCursorGroup(null);
        if (id !== selected) pick(id);
        document.querySelector<HTMLElement>(itemSelector(id))?.focus();
        return;
      }
      const item = el instanceof HTMLElement ? el.closest<HTMLElement>(".history-item") : null;
      if (item?.dataset.sessionId && item.dataset.sessionId !== selected) return pick(item.dataset.sessionId);
      if (el instanceof HTMLButtonElement && !item) return el.click();
      if (el instanceof HTMLSelectElement) return;
      if (cursorGroup !== null) return setOpen(cursorGroup, !isOpen(cursorGroup));
      continueChosen();
    },
    { ignoreInputs: false },
  );

  const chip = (cwd: string) =>
    folder === null && (
      <span className={cwd === props.currentCwd ? "history-chip here" : "history-chip"} title={cwd}>
        {folderName(cwd)}
      </span>
    );
  const shown = preview ? (talk ? talkOnly(preview.messages as UIMessage[]) : (preview.messages as UIMessage[])) : [];
  const nothing = props.sessions !== null && groups.length === 0 && (!searchesContent || answered);

  return (
    <div className="history" role="dialog" aria-modal="true" aria-label="Session history">
      <div className="history-list">
        <div className="history-top">
          {props.tabs}
          <div className="history-head">
            <input
              ref={searchBox}
              className="history-search"
              autoFocus
              placeholder="Search titles, folders, branches, chats"
              aria-label="Search sessions"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className="btn-blue history-new" onClick={props.onNew} title={props.currentCwd ? `New session in ${folderName(props.currentCwd)}` : "New session"} aria-label="New session">
              ＋
            </button>
            <button className="btn-ghost" onClick={props.onClose} aria-label="Close history">
              ✕
              <Kbd hotkey="Escape" />
            </button>
          </div>
          <div className="history-folder-row">
            <select className="history-folder-menu" aria-label="Folder" value={folder ?? ""} onChange={(e) => setFolder(e.target.value || null)}>
              <option value="">All folders</option>
              {folders.map((cwd) => (
                <option key={cwd} value={cwd} title={cwd}>
                  {folders.filter((c) => folderName(c) === folderName(cwd)).length > 1 ? cwd : folderName(cwd)}
                </option>
              ))}
            </select>
          </div>
          {searchesContent && !answered && <div className="history-searching">Searching conversations…</div>}
        </div>
        <div className="history-scroll">
          {props.sessions === null && <div className="history-empty">Loading sessions…</div>}
          {nothing &&
            (props.sessions!.length === 0 ? (
              <div className="history-empty">No past sessions yet.</div>
            ) : q ? (
              <div className="history-empty">
                No sessions match “{q}”.
                <br />
                Esc clears the search.
              </div>
            ) : (
              <div className="history-empty">No sessions in this folder.</div>
            ))}
          {groups.map(([key, list]) => {
            const open = isOpen(key);
            return (
              <section key={key} className="history-group">
                <h5>
                  <button
                    className={cursorGroup === key ? "history-group-toggle cursor" : "history-group-toggle"}
                    data-group={key}
                    aria-expanded={open}
                    disabled={Boolean(q)}
                    onClick={() => {
                      setCursorGroup(key);
                      setOpen(key, !open);
                    }}
                  >
                    <i aria-hidden="true">{open ? "▾" : "▸"}</i> {key}
                    {!open && <em>{list.length}</em>}
                  </button>
                </h5>
                {open &&
                  list.map((s) => {
                    const isCurrent = s.sessionId === props.current;
                    return (
                      <button
                        key={s.sessionId}
                        data-session-id={s.sessionId}
                        className={s.sessionId === selected ? "history-item selected" : "history-item"}
                        onClick={() => {
                          setCursorGroup(null);
                          pick(s.sessionId);
                        }}
                        aria-current={isCurrent ? "true" : undefined}
                      >
                        <span className="history-row">
                          <span className="history-title">{s.title}</span>
                          <ScreensBadge count={s.screens} />
                          <span className="history-time">{ago(s.lastModified)}</span>
                        </span>
                        <span className="history-meta">
                          {chip(s.cwd)}
                          {[s.gitBranch, isCurrent && "this session"].filter(Boolean).map((part, i) => (
                            <span key={i}>
                              {i > 0 && " · "}
                              {part === "this session" ? (
                                <b className="history-this">
                                  <i aria-hidden="true" />
                                  this session
                                </b>
                              ) : (
                                part
                              )}
                            </span>
                          ))}
                        </span>
                        {snippets.has(s.sessionId) && <span className="history-snippet">{snippets.get(s.sessionId)}</span>}
                      </button>
                    );
                  })}
              </section>
            );
          })}
        </div>
        <div className="history-keys" aria-hidden="true">
          <span>
            <kbd>/</kbd>search
          </span>
          <span>
            <kbd>↑↓</kbd>pick
          </span>
          <span>
            <kbd>←→</kbd>fold
          </span>
          <span>
            <kbd>↵</kbd>open
          </span>
          <span>
            <kbd>↵↵</kbd>continue
          </span>
          <span>
            <kbd>esc</kbd>close
          </span>
        </div>
      </div>
      <div className="history-preview">
        {!chosen ? (
          <div className="history-empty">
            Pick a session to read it here. Nothing starts until you press Fork and continue.
            <br />
            <br />
            ↑↓ to pick, ↵↵ to fork it.
          </div>
        ) : (
          <>
            <div className="history-preview-head">
              <div>
                <div className="history-title-row">
                  <div className="history-preview-title">{chosen.title}</div>
                  <ScreensBadge count={chosen.screens} />
                </div>
                <div className="history-meta">
                  {chip(chosen.cwd)}
                  {[chosen.gitBranch, ago(chosen.lastModified)].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="history-actions">
                <div className="history-talk" role="group" aria-label="Show">
                  <button className={talk ? "on" : ""} aria-pressed={talk} onClick={() => setTalk(true)}>
                    Talk only
                  </button>
                  <button className={talk ? "" : "on"} aria-pressed={!talk} onClick={() => setTalk(false)}>
                    All
                  </button>
                </div>
                <button className="btn-blue history-fork" disabled={!canContinue} onClick={continueChosen}>
                  {switching ? "Forking…" : "Fork and continue"}
                  <Kbd hotkey="Enter" />
                </button>
              </div>
            </div>
            <div className="history-note">The original stays; this chat stops and stays in History.</div>
            <div className="chat history-chat" ref={chatBox}>
              {preview === null ? (
                previewError ? (
                  <div className="history-error" role="alert" title={previewError}>
                    <span>Could not load this conversation. Its file may have moved.</span>
                    <button className="btn-ghost" onClick={() => pick(chosen.sessionId)}>
                      Try again
                    </button>
                  </div>
                ) : (
                  <div className="history-empty">Loading conversation…</div>
                )
              ) : preview.messages.length === 0 ? (
                <div className="history-empty">This session has no messages to show.</div>
              ) : shown.length === 0 ? (
                <div className="history-empty">Only tool calls in this session. Switch to All to see them.</div>
              ) : (
                shown.map((m) => <ChatItem key={m.id} message={m} />)
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
