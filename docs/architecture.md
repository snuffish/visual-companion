# Architecture

```mermaid
flowchart LR
  subgraph Browser
    App["React app<br/>(src/web)"]
    Frame["Screen frame<br/>screen port, cross-origin<br/>(src/runtime)"]
    App <-->|postMessage| Frame
  end
  subgraph "vc (Node, 127.0.0.1)"
    HTTP["AppServer<br/>HTTP + WebSocket<br/>(src/server/http/http.ts)"]
    Hub["Hub<br/>transcript, cards, screens<br/>(src/server/session/hub.ts)"]
    Agent["Agent + translator<br/>AG-UI chunks<br/>(src/server/agent/agent.ts)"]
    HTTP <--> Hub
    Hub <--> Agent
  end
  SDK["Claude Agent SDK<br/>query()"]
  App <-->|"/ws (Host + Origin)"| HTTP
  Frame -->|"screen HTML + files<br/>(screen port, screen cap)"| HTTP
  Agent <--> SDK
```

## Pieces

| Part | Files | Job |
| --- | --- | --- |
| Entry | `bin/vc`, `src/server/cli/main.ts`, `args.ts` | Parses flags, loads the token, wires the parts, prints the URL. |
| HTTP and WebSocket | `src/server/http/http.ts`, `auth.ts`, `files.ts` | Serves the app and one WebSocket per tab on the app port; screens and screen files on a second, screen-only port. |
| Hub | `src/server/session/hub.ts`, `src/server/agent/transcript.ts` | The app session: chat transcript, cards, current screen, busy state. Every tab sees the same state. |
| Cards | `src/server/agent/permissions.ts` | `canUseTool`: approvals, `AskUserQuestion` and the trust prompt, each a promise the browser settles. |
| Screens | `src/server/screens/show-screen.ts`, `src/server/session/session-files.ts` | The in-process `show_screen` MCP tool. One screen at a time; a new one supersedes the old. |
| Compare | `src/server/screens/compare.ts`, `browser.ts` | The `compare_screen` tool: screenshots the agreed mockup (from its cap URL, built server-side from the screen name) and the running page in a lazily started headless Chromium (`playwright-core`), clips both to one size, diffs them with `pixelmatch` (overall and 3×3), probes contract rows with a selector, and shows a generated `compare-<stem>-<n>.html` screen. Only Approve on that screen moves the contract to approved and logs a `compare-approved` line with the HEAD commit. |
| Live pane | `src/server/live/live-proxy.ts`, `src/server/session/live-controller.ts`, `src/runtime/live.ts`, `src/web/panes/LivePane.tsx` | The user's running app in the pane. `open_live({url})` (auto-allowed; its handler asks for each new origin on an approval card) or a URL the user types (`open-live`; the typing is the approval) passes `checkLiveUrl`: http(s), no userinfo, hostname exactly `localhost`, `127.0.0.1` or `[::1]`, never one of vc's ports. `LiveProxy` listens on a third loopback port (the live port) and forwards HTTP and WebSocket requests to that one origin, with Host, Origin and Referer as the app's own. It drops `X-Frame-Options` and the app's `frame-ancestors` (vc's app origins take their place), adds its runtime as the last `<head>` script of each page (`/__vc/live.js`, with a nonce and `'self'` added to a strict `script-src`), refuses a redirect off the origin, and keeps cookies a host cookie of the live port. The pane frames `http://127.0.0.1:<live port>/<path>`; the runtime reports the page (`ready`) and passes keys up, and `liveMessage` drops any message that is not from that frame's window at the live origin or does not match the protocol field by field. |
| Build contract | `src/server/decisions/contract.ts` | The `submit_contract` tool: rows checked with zod (at most 24, no state keys), shown as a generated `contract-<stem>-<n>.html` screen whose field names the server owns, merged by row index into server-held rows. `ContractStore` keeps the state (agreed, built, compared, approved) and the once-per-contract Stop-hook reminder. |
| Drawings | `src/server/screens/drawings.ts` | Boxes the user drags in draw mode come back in `drawings` (page coordinates at the drawn viewport width, the note, and the selectors of the elements the box covers, from `elementsIn` in the runtime). `show_screen` screenshots the screen once per width, full page, through the Compare browser; crops each box with a 16 px margin and a drawn outline (a `kind: "mark"` gets its pen strokes and arrows painted in instead: 3 px lines, 10 px arrowhead lines); saves `drawings/<screen>-<n>.png`; and returns the crops as image blocks after the JSON. If the shot fails, the JSON says why and the boxes still go through. Marks (Pen and Arrow tools, `src/runtime/`) keep their simplified strokes (RDP 1.5 px, at most 200 points per stroke and 12 strokes plus arrows per mark, checked in `src/server/session/caps.ts`) in `results.jsonl` and the draft; `screenToolContent` leaves the strokes out of the JSON Claude gets and keeps each arrow's `fromElement`/`toElement`. |
| Session export | `src/server/decisions/export.ts`, `Hub.exportSession` | `export-session` from the top bar's Export: `renderExport` builds one HTML file from every screen shown (not the generated contract and compare screens), the pick lines (inherited and this run's; the last per screen wins), `compare-approved` lines and `ContractStore.all()`. Each screen becomes a sandboxed `srcdoc` frame with the frame CSS and a `default-src 'none'` CSP; picks are marked by adding `selected` to their `data-choice` tags, and `files/` images and drawing crops are inlined as data URLs (2 MB cap each, inside the session folder only). Written to `export.html` (0600) and sent back as `session-export` for the tab to download. |
| Doctor | `src/server/cli/doctor.ts` | `vc doctor`: checks Node against the SDK's minimum, the build, the token file (`loadToken`), `claude --version`, Chrome (`resolveChrome` plus `--version`), a write to the artifact folder, a bind on 127.0.0.1 and the browser opener. No prompt is sent. Exits 1 when a check fails; Chrome and the opener only warn. |
| vc show | `src/server/cli/show.ts`, `running.ts`, `src/server/screens/cli-show.ts`, `AppServer.apiShow` | A terminal sends one screen to the running vc. Each vc run writes `.visual-companion/running/<pid>.json` (0600, in a 0700 folder) with its port, a per-run token and the git common dir, and moves it when a session switch goes to another repo. The client keeps the live runs of its own repo, checks `GET /api/vc` for the pid before it sends the token, and posts with `node:http` (no 300 s cap like fetch). `POST /api/show` sits on the app port: Host check, Bearer token, no `Origin` or `Sec-Fetch-Site` (so no browser page gets in), JSON, 10 MB cap while it streams. `cliShow` refuses while a screen waits or Claude Code is stopped, writes the linked images (PNG, JPEG, GIF, WebP, checked by magic bytes; no SVG) as `content/<stem>-img<n>.<ext>`, then `ScreenBroker.show(…, {via: "cli"})`. The pick line gets `via: "vc show"`; `findScreens` never restores a `via` screen. When the caller hangs up, the response's `close` event cancels the screen as `caller-gone`. |
| vc decisions | `src/server/cli/decisions.ts` | `latestDecisions`: `last-session.json`, `lineage`, `findDecisionLines`, `renderDecisions` with its own intro. `allDecisions`: every `results.jsonl` line under the artifact root, grouped by `session`, oldest first, entries one level down (`renderDecisions` `level: 3`). |
| Decision records | `src/server/decisions/decision-record.ts` | "Save to repo" on an approved contract (`save-decision` from the chip): asks once per repository with an approval card (allowed roots kept in `.visual-companion/decision-records.json`), renders `docs/decisions/NNNN-<mockup>.md` at the git top folder from the contract, the last pick and the `compare-approved` line, writes it with `wx` so no record is overwritten, and stores the path as the contract's `recorded`. Never commits. |
| Session menu | `src/web/chrome/SessionMenu.tsx`, `Hub.changeSetting`, `Agent.control` | `set-model`, `set-mode` and `set-effort` over the socket. The hub checks them (a model from `supportedModels()`, a mode from `PERMISSION_MODES`, an effort the model's `supportedEffortLevels` lists), applies them with `setModel`, `setPermissionMode` and `applyFlagSettings({effortLevel})` (built server-side; Query has no effort setter) and broadcasts `session-settings` with the values in effect. main starts every later session with them. |
| Agent | `src/server/agent/agent.ts`, `agui.ts`, `src/server/cli/env.ts` | Runs the SDK `query()` with the appended `src/server/agent/prompt.md`, the token and the chosen permission mode. Each `send()` is a turn; its messages go through `translateSdkStream` and come out as AG-UI chunks. |
| Bundled plugin | `src/plugin/`, `buildOptions`, `hasPluginCommands` | vc's own plugin `vc` (`.claude-plugin/plugin.json`, `skills/<name>/SKILL.md`), passed as `plugins: [{type: "local", path, skipMcpDiscovery: true}]` and read from `src/` like `prompt.md`, so the build copies nothing. Its skills show as `/vc:<name>`. It has no `hooks/` and no `.mcp.json` (`tests/plugin/plugin.test.ts`), so it runs nothing in a folder the user did not trust. When the session's command list has no `vc:` command, `main.ts` warns once on stderr. |
| Mixed-pick gate | `src/server/decisions/mix-gate.ts`, `Hub.onBeforeEdit`, `insideProject` | A `PreToolUse` hook on `EDIT_TOOLS`. Hooks run before `canUseTool` and also in `acceptEdits` and `auto`. `pendingMix` reads the session lineage's `results.jsonl` lines (`files.inherited` plus this run's lines of the current session and the sessions `restoreSession` found): a pick with a `mix` stays pending until a later version of that screen (`replaces`, which pick lines now carry, or `-vN`) is sent without a mix or a defer or delegate verdict, or a `mix-waived` line names it. While one is pending, an edit whose `file_path`/`notebook_path` resolves (symlinks included) inside the session's `cwd` and outside the artifact root is denied with a reason that names the screen and its mixed parts. The `skip_combined_mockup` tool (auto-allowed; its handler opens the app's own approval card) appends `mix-waived` on Allow. An error in the check lets the edit through and warns on stderr. |
| Shared | `src/shared/protocol.ts`, `frame-protocol.ts`, `screen-versions.ts`, `limits.ts` | Zero-dependency wire types, frame messages, screen version helpers and drawing caps shared by server, web and runtime. |
| Web app | `src/web/App.tsx`, `state/`, `chat/`, `panes/`, `chrome/` | Chat rail (`useChat`), cards, top bar and right-hand panes. |
| Screen runtime | `src/runtime/` | Runs inside each screen frame: choices, fields, ranks, sliders, comments, draw mode, live CSS variables. |

## Chat over AG-UI

The chat is TanStack `useChat` over the existing WebSocket. The backend stays on the Agent SDK.

1. The composer calls `sendMessage`. `ChatConnection.send` posts `{type: "send", text, runId}`, where `runId` is the id `useChat` made.
2. The hub adds the user message to its `Transcript` (a server-side `StreamProcessor`) and broadcasts a `MESSAGES_SNAPSHOT` to every tab, then calls `Agent.send(text, runId)`.
3. The agent opens a turn per `send()`. The SDK answers turns in order, so each result closes the head turn. Each turn gets its own `translateSdkStream`, with the browser's `runId` and the app's thread id. `includePartialMessages` makes the text stream token by token.
4. Each chunk goes to `Hub.onAgentChunk`: tool results are cut at `CAPS.value`, the chunk joins the transcript and is broadcast as `{type: "agui", chunk}`. A `RUN_ERROR` adds a notice ("Stopped.", the token message, or the error text).
5. A tab that connects gets the transcript in `hello` and `useChat` starts from it. A reconnect replaces it with a fresh snapshot. Messages sent while offline wait for that hello and go out only if its thread id is the one they were typed in (at most 100 wait); after five failed reconnects in a row the bar says the server cannot be reached. The composer draft is kept per thread in `sessionStorage`, so a reload keeps it. The same goes for a waiting screen: `ScreenPane` saves every state the frame reports, plus the footer note, under the thread id and screen file. When the frame first reports after a reload, the pane answers with a `restore` message, and the runtime's `apply` puts choices, fields, rank order, sliders and comments back without logging them as clicks. The app drops the draft once that screen stops waiting. A screen that is a new version of an earlier one gets `replaces` on its card: the file named in `show_screen`'s `replaces`, else the closest lower `-vN` of the same name (`src/shared/screen-versions.ts`). If the user sent the earlier one, its card also carries `carry`: those picks and comments, without the message. On the frame's first report, with no saved draft, the pane sends them in a `restore` with `carried: true`. The runtime tags those comments and reports them with `carried: true` until the user removes them. The compare view's Diff sends `diff-screens` with two screen ids and the pane width. The hub accepts only ids of screens it served and runs one diff at a time. `diffScreens` (`src/server/screens/screen-diff.ts`) shoots both screens as mockups through `CompareBrowser`, runs `diffPngs`, and the asking tab gets a `screen-diff` with the match, the grid and the image as a `data:` URL. The app's CSP allows images only from itself and `data:`. Nothing is written to disk.
6. Notices are system messages with `metadata.vcNotice`, so a snapshot keeps them in order. `AskUserQuestion` tool parts are not rendered; its card shows the question.

Approvals, questions, trust and screens do not go through AG-UI; they stay `card` and `screen` messages.

## A screen round trip

1. Claude calls `mcp__vc__show_screen({file, html})`. `canUseTool` allows it without a card.
2. `ScreenBroker.show` saves the file and broadcasts a `screen` message to every tab.
3. The app loads the screen in an iframe from the screen port. The server wraps the fragment with the frame CSS and the runtime script, under a per-response nonce.
4. The runtime tracks picks and posts the state to the app. **Send to Claude** submits it over the WebSocket.
5. `ScreenBroker.submit` checks the result against the size caps (titles in `labels` only for choices the result names: picked, recommended, mixed in, commented on or scored; `scores` whole numbers 1–10; `verdict` only `defer` or `delegate`), writes `result.json` atomically (temp file, then rename; and appends a line to `results.jsonl` with `followedRecommendation` and the `head` commit read by `src/server/util/git.ts` when the screen was shown), rewrites `decisions.md` from `results.jsonl` (`src/server/decisions/decisions.ts`), and resolves the tool call with `{status: "sent", file, result}`. Lines with a `type` field in `results.jsonl` are other events (`SessionFiles.appendLog`) and are not picks.

`SessionFiles` stamps the Claude Code `session` on every `results.jsonl` line, and `ContractStore.save` stamps it on each contract. When a run picks up a session (`vc --fork`, `vc --continue`, Resume, a fork from History), `main.ts`'s `restoreSession` does four things:
- `Hub.continueFrom` writes a `{t: "continues", session, from}` line to `screens.jsonl` once the new session id is known (nothing for an in-place resume).
- `lineage` follows those lines back through every session the chain continues.
- `findContracts` loads the latest contract per mockup into the store, so the chip and the Stop-hook reminder pick up again.
- `findDecisionLines` collects the pick and compare lines that other runs wrote under those sessions. They become `files.inherited`, which `writeDecisions` puts before this run's own lines.

Each run also appends to `screens.jsonl` in its app-session folder: a `shown` line for each screen, with its path and the Claude Code session it belongs to (logged once the agent reports the session id), and a `closed` line with the status and, for a cancel, the reason. When vc forks a session (`vc --fork`, or History), `findScreens` looks through every app-session folder under the artifact roots for that session's screens. `Hub.restoreScreens` puts them back in the pane under new ids. If the last screen has no `closed` line (a crash), or was cancelled by a stop, a session switch or a lost tab, it waits again. Its answer goes to Claude as a user message from `restoredAnswerText`, because the `show_screen` call that made it ended with the old process. Only paths inside a `.visual-companion` folder are accepted from the log.

## Security

- The server binds `127.0.0.1` only; there is no `--host`.
- The app needs no key: any process on this machine can open it on loopback. Every app request must name `127.0.0.1:<port>` or `localhost:<port>` as `Host`, which stops DNS-rebinding pages, and the WebSocket also needs a matching `Origin`, which keeps other sites in the browser off it.
- Screen frames load from a second loopback port, so they are cross-origin to the app and cannot reach its DOM, storage or WebSocket. That port serves only `/cap/<screen cap>/<screen id>/` and `/cap/<screen cap>/<screen id>/files/<name>`: a separate screen key that reads screens and files only. A file comes from the folder its screen was saved in, so a screen brought back from an earlier run reads that run's files. Their CSP allows only the nonce'd runtime script, blocks `connect-src` and form posts, and lets only the app's origins frame them, so scripts Claude writes into a screen do not run. The frame has no `sandbox` attribute: the Claude desktop app's browser never loads a sandboxed iframe.
- Question previews render in a frame with an empty `sandbox`: no scripts at all.
- The Live pane's app loads from a third loopback port, the live port, so it is cross-origin to the app and the screens. The live port answers only requests whose Host names it, whose Origin (when sent) is its own and whose `Sec-Fetch-Site` is not `cross-site`, so no other site can reach the user's app through vc with the app's own Origin, WebSocket included. It forwards only to the origin the user approved (on a card when Claude opened it) and never to vc's own ports, checked on every request. Only vc's app origins may frame it. The app's own scripts share the page with the live runtime and could post its messages; that is accepted, since it is the user's own app.
- `compare_screen` takes only `http(s)` URLs whose hostname is exactly `localhost`, `127.0.0.1` or `[::1]`, with no user name or password, and never vc's own two ports. The handler checks this (and the URL the page lands on after redirects) because `canUseTool` may be skipped in `auto` mode, and the browser checks it again: a route on its context aborts every request a page makes off loopback or to vc's ports, and only the mockup page may load the screen cap prefix. The first shot of each origin waits for an approval card. Screenshots are written with `wx`, mode 0600, under `content/`, where screens read them through the cap's `files/` route.
- `vc` refuses to start when Claude Code would bill an API key instead of the subscription token.
- `--permission-mode` and the session menu accept `default`, `acceptEdits`, `plan` and `auto`; `bypassPermissions` is left out on purpose.

## Tests

`npm test` runs Vitest with `query()` mocked: no network and no token. Server tests cover the HTTP routes, auth, the hub, permissions and the agent wrapper; web tests cover the screen runtime and the frame isolation.

`npm run test:e2e` (after `npm run build`) runs `tests/e2e/*.e2e.ts` against the real `AppServer`, `Hub` and built web app in headless Chrome, with a stand-in agent and no Claude session. The tests cover:
- the screen loop through a reload and Send;
- mix and match;
- a new version starting from the earlier answer, with the compare modes and a real pixel diff;
- an approval card answered in the page;
- Save to repo with its folder card.

`tests/plugin/plugin-load.test.ts` starts a real Claude Code child with the plugin and a prompt that never yields (no model turn, no tokens), in a fresh temp folder, and checks `supportedCommands()`. It runs only with `VC_PLUGIN_SMOKE=1`, since it needs `claude` and the token file. On 2026-12-04 (SDK 0.3.335) it listed the skill as `vc:redesign` with `settingSources: ["user"]` (an untrusted folder) and with all three sources, so the plugin loads whether or not the user trusts the folder. It now expects all four skills, `vc:redesign`, `vc:explain`, `vc:triage` and `vc:suggest`, under both settings.

Locally the suite is skipped when no Chrome (`VC_CHROME`, `CHROME` or the usual paths) or no build is found. In CI either one missing is an error.

CI (`.github/workflows/ci.yml`) runs typecheck, `npm test`, the build and the end-to-end suite on every pull request and on pushes to `main`.
