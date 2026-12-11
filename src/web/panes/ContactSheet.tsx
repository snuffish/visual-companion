import { stateOf } from "../state/screen-topics";
import { PHONE_QUERY, useMediaQuery } from "../state/useMediaQuery";
import { FrameBody, pad, versionLabel, type ScreenBrowse } from "./ContactStrip";

/** "Sheet · 9 screens in 5 topics": the pane header's title while the sheet is open; the phone drops the topics. */
export function sheetTitle(browse: ScreenBrowse, phone = false): string {
  const screens = browse.topics.reduce((n, t) => n + t.versions.length, 0);
  const topics = browse.topics.length;
  const title = `Sheet · ${screens} ${screens === 1 ? "screen" : "screens"}`;
  return phone ? title : `${title} in ${topics} ${topics === 1 ? "topic" : "topics"}`;
}

/**
 * The strip grown to fill the pane: one row per topic in first-shown order, one frame per version.
 * A click opens that screen and shrinks the sheet back to the strip. The screen frame stays mounted
 * underneath (hidden), so a waiting screen keeps its picks.
 */
export function ContactSheet({ browse, current }: { browse: ScreenBrowse; current: string }) {
  const phone = useMediaQuery(PHONE_QUERY);
  return (
    <div className="sheet" role="region" aria-label="Every screen, by topic">
      {browse.topics.map((topic) => (
        <div className="sheet-row" key={topic.number}>
          <div className="sheet-topic">
            <b>{topic.name}</b>
            <span>
              {pad(topic.number)}
              {topic.versions.length > 1 ? ` · ${topic.versions.length}${phone ? "" : " versions"}` : ""}
            </span>
          </div>
          <div className="sheet-frames" role="group" aria-label={`${pad(topic.number)} ${topic.name}`}>
            {topic.versions.map((v, i) => {
              const mark = stateOf(v, browse.inbox);
              return (
                <button key={v.id} className="strip-frame" aria-current={v.id === current ? "true" : undefined} aria-label={versionLabel(topic, i, mark)} onClick={() => browse.onOpen(v.id)}>
                  <FrameBody no={`v${i + 1}`} mark={mark} card={v} />
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
