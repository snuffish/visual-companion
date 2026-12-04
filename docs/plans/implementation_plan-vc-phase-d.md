# vc phase D: the running app in the pane, and agents you can steer

**Status:** plan only, nothing built. Branch `claude/visual-companion-phase-d`, stacked on PR #15 (`f12d7de`); phase C runs in parallel (PR #16). User accepted every Rec: build D0–D3 now; D4–D7 wait for C.
**Inputs:** roadmap themes 2 and 4; code read at `f12d7de`. Only D7 needs phase C.

## Goal

- Feedback happens where you see the problem: on the running app and on Compare.
- Several agents can ask you questions at once, and you can steer or stop them.

## What exists today

- **Compare is screenshots only:** `compare_screen` shoots a loopback page in headless Chrome (`compare.ts:79`).
- **Compare rules:** loopback-only URLs, origin approval card (`compare.ts:26`, `:90`); a request policy (`browser.ts:34`).
- **ComparePane** (two shown screens) is read-only: nothing there reaches Claude (`ComparePane.tsx`).
- **Frames:** screens run on their own port with the runtime injected; app CSP `frame-src` allows only that port (`auth.ts:51-77`).
- **One waiting screen:** `ScreenBroker` holds a single `waiting` slot (`show-screen.ts`).
- **B4 path:** non-waiting screens answer as a chat message.
- **Subagents are watch-only:** `SubagentTracker` reads SDK task events (`subagents.ts`); the only control is the main `interrupt` (`agent.ts:437`).

## D0. Spikes (half a day, before D4–D5)

- Can a subagent call `mcp__vc__show_screen`? Does the tool handler or `canUseTool` learn which agent called?
- Does the SDK's `Query` let vc stop one subagent (task) without interrupting the main turn?
- Can a message reach a running subagent, or only the main thread?
- Record answers in this file; D4 and D5 follow what is possible, with the fallbacks named below.

## D1. Live pane: the running app, proxied

- New pane mode **Live** beside Screen and Compare, `<Kbd>` L in the pane scope.
- URL: from Claude's new tool `open_live({url})`, or typed by the user; same loopback rule and origin card as Compare.
- vc serves the app through a proxy on a third port (the live port):
  - forwards HTTP and WebSocket (dev-server reload) to the approved origin only;
  - strips `X-Frame-Options` and the app's `frame-ancestors`, so the pane can frame it;
  - injects the screen runtime in a `live` mode as the last `<head>` script.
- App CSP adds the live port to `frame-src`; nothing else changes.
- Refuse a redirect off the approved origin, as Compare does (`compare.ts:117`).
- Width presets and Dark from B3 apply to the live frame too.

## D2. Annotate the live app

- Live mode runtime: Comment (C), Draw (D), and **Pick** (P): click elements, shift-click to add more.
- No picks, choices or Send-blocking: annotations queue in the pane until **Send to Claude**.
- What Claude gets per annotation:
  - selector, text, a 2 KB `outerHTML` excerpt, a few computed styles (colour, size, spacing);
  - a source hint when the page carries one (`data-inspector-*`, `data-source`, React `_debugSource`); else none;
  - for Draw, the cropped image as today (`drawings.ts`).
- Delivered as one chat message through the B4 path, so it works mid-turn and with no screen waiting.
- `prompt.md`: find the source from the hint or by searching the text and selector; say which file before editing.

## D3. Feedback on Compare, and the code beside the pixels

- ComparePane: Comment and Draw on the newer side; Send turns them into a chat message naming both screens.
- `compare_screen`'s screen gains a **Code** section:
  - `git diff --stat` from the mockup's pick `head` to now (the `head` is already logged per pick);
  - the files listed, each linked to its diff in the export.
- The pixel diff, row checks and Approve stay as they are.

## D4. A question inbox

- `ScreenBroker` holds many open screens instead of one `waiting` slot; each knows who asked (main or subagent id).
- Pane header shows an **Inbox** count; a list orders questions low-confidence first, then oldest.
- Answer in any order; each Send resolves only its own screen.
- **Accept recommended** on a screen with a `.recommended` option sends that pick as is, marked `accepted-default` in the log.
- `show_screen` from a subagent (if D0 allows) lands in the inbox, tagged with that subagent's name.
- Fallback if subagents cannot call it: the inbox still queues main-thread screens and `vc show` screens.
- Caps: at most 8 open screens; a 9th returns an error telling Claude to wait.

## D5. Steer subagents from the viewer

- Viewer gains **Stop** per running subagent, when D0 finds the SDK can stop one task.
- **Note to Claude:** text typed in the viewer goes to the main thread, tagged "about subagent X: …".
  - Added without starting a turn when one is running (`agent.append`); else sent.
- **Pin:** a subagent step's text can be pinned; pinned text joins that note.
- If D0 finds no per-task stop: Stop is left out, and the note asks the main thread to stop it.

## D6. Ask only where Claude is unsure

- Screens may mark the recommendation `data-confidence="high|medium|low"`.
- `prompt.md`:
  - ask a screen only for medium and low;
  - for high, go ahead and list the choice in chat as a default the user can override.
- The inbox sorts by it (D4); `decisions.md` records the confidence beside the recommendation.
- New registry field `confidence` (A1), carried to records and export.

## D7. "Why is this here?" from the live app (after phase C)

- Pick (D2) on an element also asks `vc why` (C3) with the element's source hint, or with the rows whose selector matches.
- The pane shows the owning decision, its pick and mockup, beside the element.
- Built only once PR #16 has merged into this branch.

## Security notes

- The proxied app runs on its own origin: it cannot read the vc app or the screen port.
- Messages from the live frame are checked against the runtime protocol, as screen frames are; anything else is dropped.
- The app's own scripts share the page with the injected runtime, so they could fake an annotation. Accepted: it is the user's own app.
- The live port forwards only to origins approved on the card, never to vc's own ports.

## Rollout

- One commit or small set per item: D0 → D1 → D2 → D3 → D4 → D5 → D6, then D7 after C.
- Each green on `npm run typecheck`, `npm test`, build + `test:e2e`.
- e2e: a fixture app on localhost behind the proxy; annotate, pick, send; check the chat message.
- Screenshot check for Live, Inbox and the viewer controls, as CLAUDE.md asks.

## Steps

1. D0: three spikes on subagent tool calls, per-task stop and per-task messages; record results here.
2. D1: live port proxy with header stripping, runtime injection, WebSocket forwarding; `open_live`; Live pane mode.
3. D2: live-mode runtime with Pick, annotation queue, Send to Claude through the B4 path; prompt.
4. D3: Comment and Draw in ComparePane; Code section on the compare screen.
5. D4: broker queue, Inbox list and count, Accept recommended, subagent screens if D0 allows.
6. D5: Stop (if possible), Note to Claude, Pin in the subagent viewer.
7. D6: `confidence` field, prompt rule, inbox order.
8. D7: after PR #16 merges, element → decision in the Live pane.

## Open Questions (unresolved)

1. Live pane by proxy, or by streaming a headless Chrome? Rec: proxy; it reuses the runtime and keeps the app clickable at full speed.
2. Branch: off PR #15's branch, beside phase C? Rec: yes, `claude/visual-companion-phase-d`; D7 merges #16 in later.
3. Build D now in parallel with C? Rec: yes for D0–D3; D4–D6 after C lands, since both touch `prompt.md` and the result registry.
4. Accept recommended in one click: risk of rubber-stamping? Rec: keep it, and log `accepted-default` so `decisions.md` shows it.
5. Inbox cap of 8 open screens? Rec: yes; more is noise for one person.
6. Should high-confidence defaults need any user action? Rec: no; they are listed in chat and can be overridden.
