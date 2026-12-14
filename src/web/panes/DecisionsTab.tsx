import { useHotkey } from "@tanstack/react-hotkeys";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cssEscape } from "../../shared/css-escape";
import type { RecordSummary, SkillRecordSummary } from "../../shared/protocol";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { Kbd } from "../chrome/Hotkeys";

export type DecisionsProps = {
  /** The repository's records, newest first, and this session's skill records; null until they arrive. */
  records: { root: string; list: RecordSummary[]; skills?: SkillRecordSummary[] } | null;
  /** The record opened last: its Markdown and the frame URL of its mockup copy. */
  record: { id: string; md: string; mockupUrl: string | null } | null;
  onOpen: (id: string) => void;
  onClose: () => void;
  /** Focus the filter box when this tab opens: not after the tabs were used, so the arrow keys stay on the tab list. */
  autoFocus?: boolean;
  /** The record to select first instead of the newest (the caller has asked for it already). */
  initial?: string;
};

const STATUS_LABEL: Record<RecordSummary["status"], string> = { active: "active", superseded: "superseded", revoked: "revoked", legacy: "legacy", invalid: "invalid" };

/** Records whose number, title, topic or any file has the words. */
export function filterRecords(list: RecordSummary[], query: string): RecordSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((r) => r.id.includes(q) || r.title.toLowerCase().includes(q) || (r.topic ?? "").toLowerCase().includes(q) || r.files.some((f) => f.toLowerCase().includes(q)));
}

/** Skill records whose skill, slug or file name has the words. */
export function filterSkillRecords(list: SkillRecordSummary[], query: string): SkillRecordSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((r) => r.skill.includes(q) || r.slug.includes(q) || r.file.toLowerCase().includes(q));
}

/** The record's Markdown without its `# NNNN. title` line: the header above already shows it. */
export const withoutTitle = (md: string) => md.replace(/^# [^\n]*\n+/, "");

function StatusBadge({ status }: { status: RecordSummary["status"] }) {
  return <span className={`record-status ${status}`}>{STATUS_LABEL[status]}</span>;
}

/** History's Decisions tab: the repository's decision records, filtered by file or topic, each read-only with its mockup copy. */
export function DecisionsBody(props: DecisionsProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(props.initial ?? null);
  const filterBox = useRef<HTMLInputElement>(null);
  const { onOpen } = props;

  // Esc clears a typed filter first; with an empty box the dialog closes. A prevented Escape does not close it.
  const clearFilterOnEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !query) return;
    e.preventDefault();
    setQuery("");
  };
  useHotkey("/", () => filterBox.current?.focus());
  // The dialog focuses its first tabbable (the tab list) as it opens; the filter box takes over after that.
  const { autoFocus } = props;
  useEffect(() => {
    if (!autoFocus) return;
    const t = requestAnimationFrame(() => filterBox.current?.focus());
    return () => cancelAnimationFrame(t);
  }, [autoFocus]);

  const shown = useMemo(() => filterRecords(props.records?.list ?? [], query), [props.records, query]);
  const skills = props.records?.skills ?? [];
  const shownSkills = useMemo(() => filterSkillRecords(props.records?.skills ?? [], query), [props.records, query]);
  const order = [...shown.map((r) => r.id), ...shownSkills.map((r) => r.id)];
  const pick = (id: string) => {
    setSelected(id);
    onOpen(id);
    document.querySelector<HTMLElement>(`.history-item[data-record-id="${cssEscape(id)}"]`)?.scrollIntoView?.({ block: "nearest" });
  };
  // The newest record opens on its own, so the tab never starts empty.
  useEffect(() => {
    const first = props.records?.list[0]?.id ?? props.records?.skills?.[0]?.id;
    if (selected === null && first) pick(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.records]);
  const step = (by: 1 | -1) => {
    const at = order.indexOf(selected ?? "");
    const next = at < 0 ? (by > 0 ? order[0] : order.at(-1)) : order[Math.min(order.length - 1, Math.max(0, at + by))];
    if (next) pick(next);
  };
  useHotkey("ArrowDown", () => step(1), { ignoreInputs: false });
  useHotkey("ArrowUp", () => step(-1), { ignoreInputs: false });

  const chosen = props.records?.list.find((r) => r.id === selected) ?? null;
  const chosenSkill = chosen ? null : (skills.find((r) => r.id === selected) ?? null);
  const record = props.record?.id === selected ? props.record : null;
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [selected]);

  return (
    <div className="history-body" onKeyDown={clearFilterOnEscape}>
      <div className="history-list">
        <div className="history-top">
          <div className="history-head">
            <input
              ref={filterBox}
              className="history-search"
              placeholder="Filter by file, topic, number or skill"
              aria-label="Filter decision records"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className="btn-ghost" onClick={props.onClose} aria-label="Close history">
              ✕
              <Kbd hotkey="Escape" />
            </button>
          </div>
          {props.records && <div className="history-note" title={props.records.root}>docs/decisions in {props.records.root.split("/").filter(Boolean).at(-1)}</div>}
        </div>
        <div className="history-scroll">
          {props.records === null && <div className="history-empty">Loading decision records…</div>}
          {props.records?.list.length === 0 && (
            <div className="history-empty">
              No decision records in this repository yet.
              <br />
              Save to repo on an approved build writes one.
            </div>
          )}
          {props.records && props.records.list.length + skills.length > 0 && shown.length + shownSkills.length === 0 && <div className="history-empty">No record matches “{query.trim()}”.</div>}
          <div className="history-group">
            {shown.map((r) => (
              <button key={r.id} data-record-id={r.id} className={r.id === selected ? "history-item selected" : "history-item"} onClick={() => pick(r.id)}>
                <span className="history-row">
                  <span className="history-title">{r.title}</span>
                  <StatusBadge status={r.status} />
                </span>
                <span className="history-meta">{[r.topic, r.date, r.pick && `picked ${r.pick}`].filter(Boolean).join(" · ") || r.error || "Markdown only, not checked"}</span>
              </button>
            ))}
          </div>
          {shownSkills.length > 0 && (
            <div className="history-group" role="group" aria-label="Skill records">
              <h5>Skill records in this session</h5>
              {shownSkills.map((r) => (
                <button key={r.id} data-record-id={r.id} className={r.id === selected ? "history-item selected" : "history-item"} onClick={() => pick(r.id)}>
                  <span className="history-row">
                    <span className="history-title">{r.file}</span>
                    <span className="record-status skill">/vc:{r.skill}</span>
                  </span>
                  <span className="history-meta">{`${r.slug} · ${r.saved.slice(0, 16).replace("T", " ")}`}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="history-keys" aria-hidden="true">
          <span>
            <kbd>/</kbd>filter
          </span>
          <span>
            <kbd>↑↓</kbd>pick
          </span>
          <span>
            <kbd>esc</kbd>close
          </span>
        </div>
      </div>
      <div className="history-preview">
        {chosenSkill ? (
          <>
            <div className="history-preview-head">
              <div>
                <div className="history-title-row">
                  <div className="history-preview-title">{chosenSkill.file}</div>
                  <span className="record-status skill">/vc:{chosenSkill.skill}</span>
                </div>
                <div className="history-meta">{`slug ${chosenSkill.slug} · saved ${chosenSkill.saved.slice(0, 16).replace("T", " ")} · a session note, not in the repository`}</div>
              </div>
            </div>
            <div className="record-body" ref={body}>
              {record === null ? (
                <div className="history-empty">Loading the record…</div>
              ) : (
                <div className="record-md">
                  <ChatMarkdown source={record.md} profile="record" />
                </div>
              )}
            </div>
          </>
        ) : !chosen ? (
          <div className="history-empty">Pick a record to read it here, with the mockup it was approved against.</div>
        ) : (
          <>
            <div className="history-preview-head">
              <div>
                <div className="history-title-row">
                  <div className="history-preview-title">{chosen.title}</div>
                  <StatusBadge status={chosen.status} />
                </div>
                <div className="history-meta">{[chosen.topic && `topic ${chosen.topic}`, chosen.date, chosen.files.length ? `${chosen.files.length} file${chosen.files.length === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}</div>
              </div>
            </div>
            {(chosen.supersededBy || chosen.supersedes || chosen.revoked) && (
              <div className="record-links">
                {chosen.supersededBy && (
                  <>
                    Replaced by
                    <button onClick={() => pick(chosen.supersededBy!)}>{chosen.supersededBy}</button>
                  </>
                )}
                {chosen.supersedes && (
                  <>
                    Replaces
                    <button onClick={() => pick(chosen.supersedes!)}>{chosen.supersedes}</button>
                  </>
                )}
                {chosen.revoked && <span>Revoked: {chosen.revoked}</span>}
              </div>
            )}
            <div className="record-body" ref={body}>
              {record === null ? (
                <div className="history-empty">Loading the record…</div>
              ) : (
                <>
                  {record.mockupUrl ? (
                    <iframe className="record-mockup" title={`Mockup of ${chosen.title}`} src={record.mockupUrl} />
                  ) : (
                    chosen.status !== "legacy" && <div className="history-empty">This record has no mockup copy.</div>
                  )}
                  <div className="record-md">
                    {record.md ? <ChatMarkdown source={withoutTitle(record.md)} profile="record" /> : <span className="history-empty">No Markdown beside this record.</span>}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
