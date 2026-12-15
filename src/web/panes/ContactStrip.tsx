import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { useLayoutEffect, useRef, useState, type FocusEvent } from "react";
import type { ScreenCard } from "../../shared/protocol";
import { Kbd } from "../chrome/Hotkeys";
import { SHEET_KEY } from "../chrome/pane-keys";
import { openTarget, pad, stateOf, topicState, type ScreenMark, type Topic } from "../state/screen-topics";

/** What the strip, the fan, the sheet and the finder need to draw topics and open a screen. */
export type ScreenBrowse = {
  topics: Topic[];
  inbox: ScreenCard[];
  stripOpen: boolean;
  sheetOpen: boolean;
  finderOpen: boolean;
  onStrip: (open: boolean) => void;
  onSheet: (open: boolean) => void;
  onFinder: (open: boolean) => void;
  /** Opens a screen: an inbox screen to answer, any other read-only. */
  onOpen: (id: string) => void;
};

/** The picked choice values, as the sent mark shows them. */
const picked = (card: ScreenCard) => (card.outcome?.choices ?? []).join(" ");

/** The state words a frame's name ends with, for screen readers: the dot and ✓ are not enough alone. */
export function stateWords(mark: ScreenMark, card: ScreenCard): string {
  if (mark === "waiting") return ", waiting";
  if (mark === "sent") return picked(card) ? `, sent ${picked(card)}` : ", sent";
  return "";
}

/** The state mark: a --pick dot named "waiting", ✓ and the picked letter, or nothing. */
export function StateMark({ mark, card }: { mark: ScreenMark; card: ScreenCard }) {
  if (mark === "waiting") return <span className="wait-dot" role="img" aria-label="waiting" />;
  if (mark === "sent") return <span className="sent-mark">✓{picked(card) ? ` ${picked(card)}` : ""}</span>;
  return null;
}

/** Line 1 of a frame: number, version badge, comment count, state. Line 2, when named: the topic name. */
export function FrameBody({ no, badge, name, mark, card }: { no: string; badge?: string; name?: string; mark: ScreenMark; card: ScreenCard }) {
  const comments = card.outcome?.commentCount ?? 0;
  return (
    <>
      <span className="frame-meta" aria-hidden="true">
        <span className="frame-idx">{no}</span>
        {badge && <span className="ver-badge">{badge}</span>}
        {comments > 0 && <span className="frame-comments">✎{comments}</span>}
        <span className="frame-state">
          <StateMark mark={mark} card={card} />
        </span>
      </span>
      {name && (
        <span className="frame-name" aria-hidden="true">
          {name}
        </span>
      )}
    </>
  );
}

/** A version's frame, in the fan and the sheet: `v2` and its state. */
export function versionLabel(topic: Topic, i: number, mark: ScreenMark): string {
  const card = topic.versions[i]!;
  return `v${i + 1} of ${topic.name}${stateWords(mark, card)}${card.outcome?.commentCount ? `, ${card.outcome.commentCount} comments` : ""}`;
}

/** The topic's frame label: number, name, versions, then the state of the version a click opens. */
function topicLabel(topic: Topic, target: ScreenCard, mark: ScreenMark): string {
  const versions = topic.versions.length > 1 ? `, ${topic.versions.length} versions` : "";
  const comments = target.outcome?.commentCount ? `, ${target.outcome.commentCount} comments` : "";
  return `${pad(topic.number)} ${topic.name}${versions}${stateWords(mark, target)}${comments}`;
}

/** A topic with versions: a stack that fans its versions out in a popover, oldest first. */
function VersionFan({ topic, browse, current }: { topic: Topic; browse: ScreenBrowse; current: string }) {
  const [open, setOpen] = useState(false);
  const target = openTarget(topic, browse.inbox);
  const mark = topicState(topic, browse.inbox);
  const isCurrent = topic.versions.some((v) => v.id === current);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <ToolbarButton
        render={<PopoverTrigger />}
        data-topic={topic.number}
        className="strip-frame stack"
        aria-current={isCurrent ? "true" : undefined}
        aria-label={topicLabel(topic, target, mark)}
      >
        <FrameBody no={pad(topic.number)} badge={`v${topic.versions.length}`} name={topic.name} mark={mark} card={target} />
      </ToolbarButton>
      <PopoverContent className="fan-pop" aria-label={`Versions of ${topic.name}`} side="bottom" align="start" sideOffset={8}>
        <Toolbar className="fan" aria-label={`Versions of ${topic.name}`}>
          {topic.versions.map((v, i) => {
            const m = stateOf(v, browse.inbox);
            return (
              <ToolbarButton
                key={v.id}
                className="strip-frame"
                aria-current={v.id === current ? "true" : undefined}
                aria-label={versionLabel(topic, i, m)}
                onClick={() => {
                  setOpen(false);
                  browse.onOpen(v.id);
                }}
              >
                <FrameBody no={`v${i + 1}`} mark={m} card={v} />
              </ToolbarButton>
            );
          })}
        </Toolbar>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The strip under the pane header: one frame per topic in first-shown order, ⊞ Sheet at its end. A
 * toolbar: arrows move between frames, Tab leaves. A single frame opens its screen; a stack fans out.
 */
export function ContactStrip({ browse, current }: { browse: ScreenBrowse; current: string }) {
  // A topic's second version turns its frame into a stack, a new element: focus goes back to it.
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was || was.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
    document.querySelector<HTMLElement>(`.strip [data-topic="${was.dataset.topic}"]`)?.focus();
  }, [browse.topics]);
  const track = (e: FocusEvent) => {
    focused.current = (e.target as HTMLElement).closest<HTMLElement>("[data-topic]");
  };
  return (
    <Toolbar className="strip contact-strip" aria-label="Screens by topic" onFocus={track}>
      {browse.topics.map((topic) => {
        if (topic.versions.length > 1) return <VersionFan key={topic.number} topic={topic} browse={browse} current={current} />;
        const card = topic.versions[0]!;
        const mark = stateOf(card, browse.inbox);
        return (
          <ToolbarButton
            key={topic.number}
            data-topic={topic.number}
            className="strip-frame"
            aria-current={card.id === current ? "true" : undefined}
            aria-label={topicLabel(topic, card, mark)}
            onClick={() => browse.onOpen(card.id)}
          >
            <FrameBody no={pad(topic.number)} name={topic.name} mark={mark} card={card} />
          </ToolbarButton>
        );
      })}
      <ToolbarButton className="mode-off sheet-btn" aria-label="⊞ Sheet" title="Grow the strip into the sheet: every topic and version" onClick={() => browse.onSheet(true)}>
        ⊞ Sheet
        <Kbd hotkey={SHEET_KEY} />
      </ToolbarButton>
    </Toolbar>
  );
}
