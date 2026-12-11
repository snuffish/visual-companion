import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@ui-sdk/react/command";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { ScreenCard } from "../../shared/protocol";
import { Kbd } from "../chrome/Hotkeys";
import { FINDER_KEY } from "../chrome/pane-keys";
import { pad, stateOf, type ScreenMark, type Topic } from "../state/screen-topics";
import { PHONE_QUERY, useMediaQuery } from "../state/useMediaQuery";
import { AppDialog } from "../ui/AppDialog";
import { AppPopover } from "../ui/AppPopover";
import type { ScreenBrowse } from "./ContactStrip";

export type FinderFilter = "waiting" | "sent" | "commented";
const FILTERS: { value: FinderFilter; label: string }[] = [
  { value: "waiting", label: "Waiting" },
  { value: "sent", label: "Sent" },
  { value: "commented", label: "Commented" },
];

/** One finder row: a screen version, with its topic and the match to mark. */
export type FinderRow = { card: ScreenCard; topic: Topic; version: number; mark: ScreenMark; match: [number, number] | null };

/**
 * The rows for `query` and the pressed chips: every screen version, topics in first-shown order and
 * versions newest first. The query matches a file name substring (case ignored) or a topic number
 * (`2`, `02`). Chips each let through their own screens; none pressed lets all through.
 */
export function finderRows(topics: Topic[], inbox: ScreenCard[], query: string, filters: FinderFilter[]): FinderRow[] {
  const q = query.trim().toLowerCase();
  const rows: FinderRow[] = [];
  for (const topic of topics) {
    const numberHit = q !== "" && /^\d+$/.test(q) && (Number(q) === topic.number || pad(topic.number).startsWith(q));
    for (let i = topic.versions.length - 1; i >= 0; i--) {
      const card = topic.versions[i]!;
      const at = q ? card.file.toLowerCase().indexOf(q) : -1;
      if (q && at < 0 && !numberHit) continue;
      const mark = stateOf(card, inbox);
      if (filters.length && !filters.some((f) => (f === "commented" ? (card.outcome?.commentCount ?? 0) > 0 : f === mark))) continue;
      rows.push({ card, topic, version: i + 1, mark, match: at >= 0 ? [at, at + q.length] : null });
    }
  }
  return rows;
}

/** The file name with the matched slice in bold, as React text: screen names are never parsed as markup. */
function Name({ file, match }: { file: string; match: FinderRow["match"] }) {
  if (!match) return <>{file}</>;
  return (
    <>
      {file.slice(0, match[0])}
      <b>{file.slice(match[0], match[1])}</b>
      {file.slice(match[1])}
    </>
  );
}

const markText = (r: FinderRow) => (r.mark === "waiting" ? " · waiting" : r.mark === "sent" ? ` · ✓${r.card.outcome?.choices.length ? ` ${r.card.outcome.choices.join(" ")}` : ""}` : "");

/** Input, chips and rows; shared by the desktop popover and the phone panel. */
function FinderBody({ browse, onPick }: { browse: ScreenBrowse; onPick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FinderFilter[]>([]);
  const rows = finderRows(browse.topics, browse.inbox, query, filters);
  // The pane's letter keys (S, G S, L, I, Shift+R) would fire from the chips and rows; the field takes them as typing anyway.
  const keepKeys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) e.stopPropagation();
  };
  return (
    <div className="finder-body" onKeyDown={keepKeys}>
      <Command filter={false} query={query} onQueryChange={(q) => setQuery(q)} onAction={onPick}>
        <CommandInput className="finder-input" aria-label="Name or number" placeholder="Name or number" />
        <ToggleGroup className="finder-chips" aria-label="Show only" multiple value={filters} onValueChange={(v) => setFilters(v as FinderFilter[])}>
          {FILTERS.map((f) => (
            <Toggle key={f.value} value={f.value} className={filters.includes(f.value) ? "mode-on" : "mode-off"}>
              {f.label}
            </Toggle>
          ))}
        </ToggleGroup>
        <CommandEmpty className="finder-empty">No screens match</CommandEmpty>
        <CommandList className="finder-list" aria-label="Screens">
          {rows.map((r) => (
            <CommandItem key={r.card.id} value={r.card.id} className="finder-row" aria-label={`${pad(r.topic.number)} ${r.card.file}, v${r.version}${r.mark === "waiting" ? ", waiting" : r.mark === "sent" ? ", sent" : ""}`}>
              <span className="finder-no" aria-hidden="true">
                {pad(r.topic.number)}
              </span>
              <span className="finder-name" aria-hidden="true">
                <Name file={r.card.file} match={r.match} />
              </span>
              <span className="finder-st" aria-hidden="true">
                v{r.version}
                {markText(r)}
              </span>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </div>
  );
}

/**
 * ⌕ Go to: finds a screen by name or topic number, filtered by its state. A popover under the pane
 * header, a panel over the pane on the phone; `open` is the app's, so G S can drive it. Escape closes
 * it at once and focus returns to the button.
 */
export function ScreenFinder({ browse }: { browse: ScreenBrowse }) {
  const open = browse.finderOpen;
  const phone = useMediaQuery(PHONE_QUERY);
  // A fresh field and chips for the next open; bumped on close so the open field keeps its focus.
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (!open) setGeneration((g) => g + 1);
  }, [open]);
  const label = (
    <>
      ⌕ Go to
      <Kbd hotkey={FINDER_KEY} />
    </>
  );
  // Command's own Escape would clear the field first; the finder closes at once instead.
  const closeOnEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    e.preventDefault();
    browse.onFinder(false);
  };
  if (phone)
    return (
      <>
        <button type="button" className={open ? "mode-on" : "mode-off"} aria-expanded={open} onClick={() => browse.onFinder(!open)}>
          {label}
        </button>
        <AppDialog scope="finder" label="Go to screen" open={open} onOpenChange={browse.onFinder} className="finder-panel">
          <div className="finder-panel-h">
            <h2>Go to screen</h2>
            <button type="button" className="finder-close" aria-label="Close" onClick={() => browse.onFinder(false)}>
              ✕
            </button>
          </div>
          <div onKeyDownCapture={closeOnEscape}>
            <FinderBody key={generation} browse={browse} onPick={(id) => browse.onOpen(id)} />
          </div>
        </AppDialog>
      </>
    );
  return (
    <AppPopover
      label="⌕ Go to"
      popupLabel="Go to screen"
      triggerClassName={open ? "mode-on" : "mode-off"}
      className="finder-pop"
      open={open}
      onOpenChange={browse.onFinder}
      trigger={label}
    >
      <div onKeyDownCapture={closeOnEscape}>
        <FinderBody key={generation} browse={browse} onPick={(id) => browse.onOpen(id)} />
      </div>
    </AppPopover>
  );
}

