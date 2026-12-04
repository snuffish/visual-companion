# vc phase D: the running app in the pane, and agents you can steer

**Status:** D0–D3 done on branch `claude/visual-companion-phase-d`, draft PR #17 (stacked on PR #15). Phase C (PR #16) has since merged into #15's branch and is merged here, so D4–D7 are unblocked; they are not built in this PR. User accepted every Rec.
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

## D0. Spikes (done)

- Can a subagent call `mcp__vc__show_screen`? Does the tool handler or `canUseTool` learn which agent called?
- Does the SDK's `Query` let vc stop one subagent (task) without interrupting the main turn?
- Can a message reach a running subagent, or only the main thread?

**Answers** (SDK 0.3.335, Claude Code 2.1.336, 2026-12-04; `tests/spikes/d0-sdk.test.ts` runs the real `query()` against `tests/spikes/fake-cli.mjs`, a stand-in CLI on the SDK's stdin/stdout protocol; no model run):

1. **Who called show_screen.** `canUseTool`'s options carry `agentID` (the subagent's `task_id`) and `toolUseID` for a call made inside a subagent; absent on the main thread. The tool handler's `extra._meta` carries only `claudecode/toolUseId`: the CLI's MCP call path (`CMa` in the 2.1.336 binary) stamps `claudecode/agentId` only for a few named servers, never for an `sdk` server called `vc`. So vc learns the caller by joining the handler's `toolUseId` with either `canUseTool`'s `agentID` for that `toolUseID`, or the subagent's own assistant message (it carries `agent_id` = task id and the `tool_use` block id). The stream route works even when `canUseTool` is skipped (auto mode, allow rules); D4 uses it, with `canUseTool` as a second source. Whether a given subagent type has `mcp__vc__*` in its tool list is its definition's business (general-purpose inherits all tools); not checked with a real model run.
2. **Stop one subagent.** `Query.stopTask(taskId)` sends its own `stop_task` control request (no `interrupt`); the task ends with a `task_notification` of status `stopped`. `Options.perTaskStopAffordance: true` declares that vc renders a per-task stop, so the main Stop (`interrupt`) spares background agents. `Query.backgroundTasks(toolUseId)` can first move one foreground subagent to the background. The spike checks the SDK side only; that the CLI stops a *foreground* subagent and the main turn goes on is to be checked with a real session when D5 is built.
3. **Message a running subagent.** Not from the host, as far as the SDK documents: `SDKUserMessage` has no recipient field (`parent_tool_use_id` answers a tool call; its `agent_id` is documented as the subagent that *produced* a message, since output messages share the type, and no input routing is promised). vc does not rely on it, so every host message goes to the main thread. The main thread can pass it on with the `SendMessage` tool to a subagent started with a `name` (Agent tool input), while it runs.

So D4 keeps "subagent screens in the inbox" (caller found from the stream), and D5 gets a per-task Stop (`stopTask`) and a note through the main thread, which may relay it with `SendMessage`.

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

**Built (D1), with these changes from the text above:**
- A URL the user types needs no card: typing it is the approval. Claude's `open_live` asks once per origin (localhost and 127.0.0.1 on one port count as one).
- Dark cannot emulate `prefers-color-scheme` inside a frame; it sets `color-scheme: dark`, the `dark` and `vc-theme-dark` classes and `data-theme="dark"` on `<html>`, which covers the common setups.
- The live runtime is its own small bundle (`dist/runtime/live.js`, `vite.live.config.ts`), served from the live origin at `/__vc/live.js` rather than inlined, so a `script-src 'self'` app needs no change; where the app's `script-src` uses nonces or `'strict-dynamic'`, the proxy adds its own nonce. The screen runtime's `frame.css` styles whole screens and is not added to the user's app.
- The live port also refuses requests with a foreign Origin or `Sec-Fetch-Site: cross-site`: without that, any site could reach the user's dev server through vc with the app's own Origin (the proxy rewrites it).

## D2. Annotate the live app

- Live mode runtime: Comment (C), Draw (D), and **Pick** (P): click elements, shift-click to add more.
- No picks, choices or Send-blocking: annotations queue in the pane until **Send to Claude**.
- What Claude gets per annotation:
  - selector, text, a 2 KB `outerHTML` excerpt, a few computed styles (colour, size, spacing);
  - a source hint when the page carries one (`data-inspector-*`, `data-source`, React `_debugSource`); else none;
  - for Draw, the cropped image as today (`drawings.ts`).
- Delivered as one chat message through the B4 path, so it works mid-turn and with no screen waiting.
- `prompt.md`: find the source from the hint or by searching the text and selector; say which file before editing.

**Built (D2), with these changes from the text above:**
- Comment and Draw reuse the screen runtime's modules over the app's `<body>`; the floating comment index is hidden, since the pane's queue lists every note. In Comment and Pick the app gets no pointer or click events; in Draw it does (the drawing module needs them).
- The queue lives in the pane per load of the page, so notes survive a navigation or a dev-server reload; × on a note of the page in view asks the frame to drop it, on an earlier page the pane drops it.
- Drawn areas are cropped from a fresh full-page shot of the app's own URL (compare_screen's browser, page policy), not from the frame: a cross-origin frame cannot be captured. The message says the crop may not show state the user had changed. At most 8 crops per Send.
- Keys held with Ctrl or Cmd stay in the frame, as with screen frames, so Send's hotkey works from the pane, not from inside the app.
- Notes on one page come in the order comments, drawings, picks, not the order they were made.

## D3. Feedback on Compare, and the code beside the pixels

- ComparePane: Comment and Draw on the newer side; Send turns them into a chat message naming both screens.
- `compare_screen`'s screen gains a **Code** section:
  - `git diff --stat` from the mockup's pick `head` to now (the `head` is already logged per pick);
  - the files listed, each linked to its diff in the export.
- The pixel diff, row checks and Approve stay as they are.

**Built (D3), with these changes from the text above:**
- Compare notes go through the same path as a `wait: false` screen's answer (`Hub.submit`), so they answer no screen; the message names both screens and asks for a new version (`replaces`) when the notes call for changes. Drawn boxes are cropped as show_screen crops them. After Send the newer screen loads again, clean.
- "To now" means the working tree: `git diff --numstat <pick head>` covers what was committed since and what is not, and untracked files are listed as new (git diff leaves them out). Symlinks are listed but never read.
- The diffs are saved as `compare-<stem>-<n>-code.json` beside the screenshots, and the Code section links each file to its diff on the compare screen itself; the export shows the same section under the approved build (compare screens are not in the export), with the `compare-approved` line naming the file. A link opens at the closed diff; the user opens it there (screens run no script of their own).
- No pick with a commit (outside git, or a pick sent before HEAD was read): no Code section.

## D4. A question inbox

- `ScreenBroker` holds many open screens instead of one `waiting` slot; each knows who asked (main or subagent id).
- Pane header shows an **Inbox** count; a list orders questions low-confidence first, then oldest.
- Answer in any order; each Send resolves only its own screen.
- **Accept recommended** on a screen with a `.recommended` option sends that pick as is, marked `accepted-default` in the log.
- `show_screen` from a subagent lands in the inbox, tagged with that subagent's description (D0: the handler's `claudecode/toolUseId` joined with the `agent_id` on the subagent's assistant message that holds that `tool_use`, or with `canUseTool`'s `agentID`).
- A call whose caller cannot be found is tagged main; the inbox still queues main-thread screens and `vc show` screens.
- Caps: at most 8 open screens; a 9th returns an error telling Claude to wait.

## D5. Steer subagents from the viewer

- Viewer gains **Stop** per running subagent: `Query.stopTask(task_id)` (D0), with `perTaskStopAffordance: true` in the options so the main Stop spares background agents. Check with a real session that a foreground subagent stops and the main turn goes on; if it does not, background it first (`backgroundTasks(toolUseId)`), then stop it.
- **Note to Claude:** text typed in the viewer goes to the main thread, tagged "about subagent X: …" (D0: no host message reaches a subagent). The note tells Claude it may pass it on with `SendMessage` when the subagent has a name.
  - Added without starting a turn when one is running (`agent.append`); else sent.
- **Pin:** a subagent step's text can be pinned; pinned text joins that note.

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

1. D0 (done): three spikes on subagent tool calls, per-task stop and per-task messages; results above.
2. D1 (done): live port proxy with header stripping, runtime injection, WebSocket forwarding; `open_live`; Live pane mode.
3. D2 (done): live-mode runtime with Pick, annotation queue, Send to Claude through the B4 path; prompt.
4. D3 (done): Comment and Draw in ComparePane; Code section on the compare screen.
5. D4: broker queue, Inbox list and count, Accept recommended, subagent screens (caller from the stream, D0).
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
