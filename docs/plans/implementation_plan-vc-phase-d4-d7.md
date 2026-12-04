# vc phase D4–D7: question inbox, steerable subagents, confidence, why from the live app

**Status:** D4–D7 built on branch `claude/visual-companion-phase-d4-d7`, draft PR #20 (base main). User accepted every Rec. Each item's changes from the text are under "Built (Dn)". Not run here: a real Claude session (no vc token in the build container); the checks it would settle are listed under D5's "Open".
**Inputs:** `implementation_plan-vc-phase-d.md` (D0 spike answers); code read at `f18c8bd`.

## Goal

- Several agents ask at once; the user answers in any order.
- The user can stop or redirect one subagent without stopping the turn.
- Claude asks only where it is unsure.
- In the Live pane, a picked element shows the decision that put it there.

## What exists today

- **One open screen:** `ScreenBroker.waiting` is a single slot. Each `show` supersedes the open one (`show-screen.ts:156`).
- **Detached screens:** a `wait: false` or restored screen is marked by `restoredId`. Its answer goes to `onDetachedAnswer`, which `ScreenController` turns into a chat message.
- **`vc show`:** refused with 409 while any screen waits (`cli-show.ts:80`).
- **Web state:** one `screen` and one `sentScreen` (`state.ts:19`).
- **Subagents are watch-only.**
  - `SubagentTracker` already sees every subagent `tool_use` block (`subagents.ts:87`).
  - `Agent.interrupt` is the only control (`agent.ts:437`).
  - `agent.append` adds text to a running turn (`agent.ts:431`).
- **D0 answers:**
  - Only the handler's `extra._meta["claudecode/toolUseId"]` reaches vc. The caller comes from the stream, or from `canUseTool`'s `agentID`.
  - `Query.stopTask(taskId)` exists.
  - No host message reaches a subagent; the main thread can relay with `SendMessage`.
- **Recommendation:** read in the runtime from `.recommended` inside a `[data-choice]` (`inputs.ts:187`). Logged as `recommended` and `followedRecommendation`.
- **Live Pick:** sends a `LiveElement` with a selector and a `source` hint (`live-element.ts:61`).
- **`why(root, path, line)`:** returns the active records for a file or line (`why.ts:124`). Rows carry an optional `selector`.

## D4. A question inbox

**Broker**
- Replace `waiting` with `open: Map<id, OpenScreen>`, where `OpenScreen = { card, resolve, asker, detached }`.
- `asker`: `main`, `subagent:<taskId>` (with its title), or `cli`. `restoredId` becomes the per-screen `detached` flag.
- A new `show` supersedes only the open screen of the same asker. Today's rule holds per asker, so parallel subagents do not knock each other's screens out.
- `submit`, `event` and `cancelIf` work by id. `update(file)` finds the open screen with that file.
- `current()` gives way to `openScreens()`. Callers to adjust: `cli-show`, `ScreenController.submit`, `contract.ts` and `compare.ts`.
- Cap: `CAPS.openScreens = 8`. A 9th `show` fails: "8 screens wait for the user; wait for an answer before showing more".
- Ends:
  - Stop cancels main's waiting screens and keeps detached ones (as now).
  - A subagent that ends (the tracker reports status ≠ running) cancels its screens.
  - Back to CLI and a lost browser cancel all.
- `vc show` is no longer refused while another screen waits; it is the `cli` asker, subject to the cap.

**Who asked (D0)**
- `showScreenServer`'s handler reads `claudecode/toolUseId` from `extra._meta`.
- New `AskerIndex` (agent side), filled from two sources:
  - the tracker records `toolUseId → taskId` for each subagent `tool_use`;
  - `canUseTool` records `toolUseID → agentID` when it runs.
- The handler waits up to 300 ms for the id to appear (the stream may lag the call); otherwise the asker is main.
- `ScreenCard` gains `asker: { kind, id?, label? }` and `openedAt`.

**Pane**
- State: `screen` becomes `inbox: ScreenCard[]` plus `viewing: id`. `sentScreen` stays for the last answered screen.
- Hello carries every open screen. `screen` adds a card or updates it in place; `screen-closed` removes one.
- Header: an **Inbox** button with a count, `<Kbd>` I in the pane scope, shown only when 2 or more screens are open.
  - Its list rows show the file, the asker tag (Main, a subagent's title, Terminal) and age.
  - Order: confidence (D6), then oldest first.
- A newly shown screen opens in the pane only when nothing is open or the user is not mid-edit; otherwise it waits in the inbox.
  - Mid-edit means a pick, field or comment the user has not sent.
  - A toast names the new screen.
- After Send, the pane opens the next screen in inbox order.

**Accept recommended**
- `sfoot` button, shown when the screen has a recommendation and no required field.
- The pane asks the frame (a new frame-protocol message) to set the recommended choices, clear the others, and send.
- The result carries a new registry field `acceptedDefault: true` (A1). `decisions.md` and records show "accepted the recommendation".
- Hotkey: a key free in the pane scope, chosen at build and shown with `<Kbd>`.

**Prompt**
- `prompt.md`, section show_screen: screens no longer block one another; subagents may show screens. Each asker has one open screen; a new one replaces it. Mind the cap of 8.

**Built (D4), with these changes from the text above:**
- `ScreenBroker.current()` stays, as "the newest open screen" (tests and one-screen callers); vc's own callers use `openScreens()` and `isOpen(id)`. `show` takes `asker` and `onOpen` in its options, and the cap check throws before the HTML is written.
- Stop cancels only main's waiting screens (wait: false ones stay, as before). A subagent's screens close when the tracker reports that subagent ended (`subagent-ended`); `vc show`'s screen is another session's and is left alone (before, Stop cancelled it too).
- `vc show` answers 409 only when 8 screens of other askers wait. A second `vc show` supersedes the first, since they are one asker (`cli`).
- `submit_contract` and `compare_screen` carry their caller's asker too, so a subagent's contract does not supersede main's screen.
- The asker label is the subagent's description from the tracker, or "Subagent" when the tracker has not seen it yet. Restored screens come back as main's, and still only the last one waits again.
- Web state keeps `screen` as the inbox card in view (instead of a `viewing` id), beside `inbox` and `arrived` (a screen that came while another was open). A superseded screen leaves the pane empty until its new version arrives, so the pane does not flash another inbox screen in between.
- Mid-edit means the screen's choices, fields, ranks, sliders, comments, drawings, edits, tokens, mix or scores differ from how it came up (or from what was carried over), or the footer note has text. Drafts of inbox screens not in view are kept, so switching back restores the picks.
- The Inbox button sits in the screen pane's header; I opens it from the pane and from inside the screen frame (a view key). The toast sits above the footer, and clicking it opens the screen.
- Accept recommended: Shift+R in the pane scope, never from inside the frame (it sends). The frame says when it is offered: a `.recommended` choice and no `[required]` field, rank or slider. It is hidden when the verdict is Defer or Ask someone else. Comments, drawings, the footer note and composer text go with it, as with Send. The decisions.md line reads "Accepted the recommendation in one click (Accept recommended)".
- Inbox order is oldest first until D6 adds confidence.

## D5. Steer subagents from the viewer

- **Stop:**
  - `Options.perTaskStopAffordance: true`, plus `Agent.stopTask(taskId)` calling `Query.stopTask`.
  - Protocol `stop-subagent {id}`. A Stop button per running subagent in the viewer and in the `SubagentBar` row.
  - First check in a real session that a foreground subagent stops and the main turn goes on. If it does not: `backgroundTasks(toolUseId)` first, then `stopTask`.
- **Note to Claude:**
  - The viewer has a text box; protocol `subagent-note {id, text, pins}`.
  - The hub builds "About subagent <title> (task <id>, name <name>): <text>", then adds the pinned steps as quotes, capped at 4 KB.
  - During a turn it goes through `agent.append`; when idle, through `hub.submit`.
  - The text adds: "If it has a name, you may pass this on with SendMessage."
  - The tracker records the Agent call's `input.name` as `SubagentInfo.name`.
- **Pin:** a pin toggle on each step in the viewer. It is client state, cleared after the note is sent.
- **Log:** `subagent-stop` and `subagent-note` events go to `events.jsonl` with counts only.

**Built (D5), with these changes from the text above:**
- The note always goes through `hub.submit`, mid-turn too, as the Live pane's notes and a `wait: false` answer do: it is queued after the running turn. `agent.append` (`shouldQuery: false`) is only read with the next prompt, so a note sent near the end of a turn could sit unread (Rec 6). Whether the CLI hands a message queued mid-turn to the model inside that turn is one of the real-session checks below.
- The relay line names whom to send to: `SendMessage (to: "<name>")`, or the task id when the Agent call gave no name. For a subagent that already ended it says to act on the note directly.
- Pins are step numbers counted from the subagent's first step (dropped ones count), so the server quotes its own copy of the steps; the browser never sends step text. At most 50 pins; the quotes stop at 4 KB, and the note says how many were left out.
- `subagent-stop` logs `background`; `subagent-note` logs `chars` and `pins`. Neither logs text.
- The bar's Stop acts on the newest running subagent (the one the bar shows); the viewer has Stop on the selected one. Stop has no hotkey; the note sends with Mod+Enter (shown as `<Kbd>`).
- A stop that the SDK refuses comes back to the tab as an error. Foreground subagents get no special path yet (no `backgroundTasks` first): that waits on the real-session check.

**Open (needs a real Claude session; none could run here, no API token):**
- A subagent's `show_screen` lands in the inbox tagged with its description (only checked with a synthetic stream and `_meta`).
- Stop on a foreground subagent ends it and the main turn goes on. If not: `backgroundTasks(toolUseId)` first, then `stopTask`.
- A note reaches Claude and Claude relays it with `SendMessage`; and whether a note queued mid-turn reaches the model within that turn.

## D6. Ask only where Claude is unsure

- Markup: `data-confidence="high|medium|low"` on the `.recommended` element or its `[data-choice]`.
- Runtime: reads it with `recommended()`. New registry field `confidence` (A1), carried to `results.jsonl`, records and export.
- Server: `show` reads it from the HTML with a small parse into `card.confidence`, so the inbox can sort before Send.
- Inbox order: low, medium, unmarked, high; ties oldest first.
- `decisions.md`: "Recommended: X (confidence low)".
- `prompt.md`:
  - ask a screen only at medium and low;
  - at high, go ahead and list the choice in chat as a default the user can override;
  - a subagent follows the same rule.

**Built (D6), with these changes from the text above:**
- Several recommendations with different levels: the lowest counts, in the runtime and in the server's parse alike. A `data-confidence` on any other element is ignored, and so is a value other than high, medium or low.
- The server's parse reads start tags only (a tag that carries `data-confidence` and either `data-choice` or a `recommended` class). It runs again on `update_screen`, and for a screen brought back after a restart.
- `confidence` is a registry field with no line of its own: decisions.md, the record's `.md`, the export and `vc why` put it in the Recommended line, "Recommended: X (confidence low; followed)".
- The inbox list tags low and medium screens (LOW, MEDIUM); high and unmarked carry no tag. "Next after Send" follows the same order.

## D7. "Why is this here?" from the live app

- Pick in the Live pane also asks the server, with protocol `live-why {source?, selector}`:
  - with a source hint: `why(root, repoPath(file), line)`;
  - without one: the server sends the active rows with a `selector` (record id, row id, selector), and the frame tests `el.closest(sel)` for each. Testing in the frame works on the real DOM, not on text.
- Reply `live-why-result`: matched records (id, topic, what was picked, recommended or followed, mockup, the rows hit).
- LivePane: a card beside the queue item lists them. A record opens in the Decisions tab with its mockup copy.
- Cost: one blame at a time, cached by file and line for the page load. A source outside the repo answers "outside the repository".
- No record found: the card says so. A Pick is never blocked on it.

**Built (D7), with these changes from the text above:**
- The pane asks once per pick (the annotation id), sending the page load id; the server caches answers by load, file and line, at most 200, and runs one lookup at a time. The session folder's repository comes from `HubOptions.repoRoot` (as the Decisions tab), so a folder outside git answers "not in a git repository".
- A source hint resolves against the session folder (relative) or as it is (absolute, React's debug source); a `file://` prefix and a query are dropped. A hint outside the repository says "<file> is outside the repository".
- Without a hint, the server sends every active record's rows that carry a selector (at most 200 rows). The frame tests `document.querySelector(<pick's selector>).closest(<row selector>)` and answers with the hit row keys; the pane keeps the records with a hit, each with only the rows it hit. A pick on an earlier page of the queue is not matched again (its frame is gone) and keeps "Looking…".
- The card lists per record: number and topic (a button that opens History on the Decisions tab with that record and its mockup), what was picked, followed or overrode the recommendation with its confidence, "mockup" when the record has a copy, and the rows hit. With a source hint the rows are those whose label or selector shows up in the file (`why`'s own rule).
- The card sits under the pick in the queue, not beside it: the queue runs the pane's full width.
- "Update the roadmap page" (step 9): there is no roadmap page in the repository; the user guide gained the inbox, Accept recommended, confidence, the subagent Stop and note, and the Live pane's records instead.

## Follow-ups after #20

- **Restore:** every screen of main's that still waited comes back after a restart, not only the last one shown. Before, a subagent's screen shown after main's made main's look closed, and the subagent's came back as main's. The shown log line now says `asker: "subagent"` (never brought back) and `done: true` for a restored screen that no longer waits, so a later restart leaves it closed. Since main has one open screen at a time, in practice that is main's screen plus nothing else; restored ones keep their first `at` for inbox order.
- **Live why:** a pick matched by selector whose page has gone from the frame says "Its page is no longer open…" instead of "Looking…" forever.
- **Shortcuts dialog:** a fixed "Pane" section lists L, I and Shift+R. The keys live in `src/web/chrome/pane-keys.ts`; they stay in the pane scope and cannot be rebound.

## Security notes

- The asker label comes from the SDK stream, not from the screen's HTML. A screen cannot claim to be from main.
- Selectors sent to the live frame come from the user's own records. A bad selector is caught in the frame and skipped.
- A subagent note is the user's own text, capped by `CAPS.message`.

## Rollout

- One commit or small set per item: D4 → D6 → D5 → D7. D6 goes before D5 because the inbox order needs `confidence`.
- Each green on `npm run typecheck`, `npm test`, build + `test:e2e`.
- Unit tests:
  - broker: per-asker supersede, cap, end of a subagent cancels its screens, `update` by file;
  - AskerIndex: stream first, `canUseTool` first, timeout falls back to main;
  - tracker: `name`;
  - why matching by selector.
- e2e:
  - two screens open (main and `vc show`), answered out of order;
  - Accept recommended;
  - Live Pick shows a record from a fixture `docs/decisions/0001-*.json`.
- Real session, once: a subagent's `show_screen` lands tagged; Stop on a foreground subagent; a note relayed with SendMessage.
- Screenshot check for the Inbox list, Accept recommended, viewer Stop and note, and the Live why card.

## Steps

1. Branch `claude/visual-companion-phase-d4-d7` off `f18c8bd`; draft PR with base main.
2. D4 broker: `open` map, askers, per-asker supersede, cap, ends; adjust cli-show, contract, compare, ScreenController.
3. D4 caller: AskerIndex from tracker and canUseTool; handler reads `claudecode/toolUseId`; card `asker`, `openedAt`.
4. D4 pane: inbox state, hello, Inbox button and list, open-next after Send, toast; prompt.md.
5. D4 Accept recommended: frame message, `acceptedDefault` field, decisions.md wording.
6. D6: `data-confidence`, `confidence` field, server parse into the card, inbox order, decisions.md, prompt rule.
7. D5: `perTaskStopAffordance`, `stopTask`, Stop buttons; real-session check; tracker `name`; note and pins.
8. D7: `live-why` with source and selector paths, LivePane card, Decisions tab link.
9. e2e, screenshots, real-session check; update the roadmap page.

## Open Questions (unresolved)

1. Start now off `f18c8bd`, or wait for #19 to merge? Rec: start now with base main; the diff shrinks to D4–D7 once #19 merges.
2. Should a subagent's open screens be cancelled when it ends? Rec: yes; its answer would have nowhere to go.
3. Should a new screen take over the pane while the user is mid-edit? Rec: no; it waits in the inbox with a toast.
4. Accept recommended on screens with required fields, ranks or sliders? Rec: no; choices only, so one click never sends values the user did not see.
5. Where do unmarked screens sort? Rec: between medium and high.
6. Should a note to Claude start a turn when none is running? Rec: yes; otherwise it would be lost.
