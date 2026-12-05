# Plan: E2 spike, vc screens in other hosts (MCP Apps)

## Status

Run (S0–S5). Verdict: **go**, with the result path changed (see Findings). A spike: it answers questions and ships no feature. Spike code: `scripts/spike/` (not for merge as is). Real hosts: `real-session-checks-e2-spike.md`, not run yet.

## Inputs

- Roadmap, theme 5: "vc screens and picks published as MCP Apps; other servers' UIs shown in vc". Gain: screens outside the vc app.
- MCP Apps (SEP-1865): a tool names a `ui://` resource that the host renders in a sandboxed frame and talks to over postMessage.
- PR #36 (merged): an A2UI spike inside vc. It added `show_surface` / `update_surface`, the catalog `vc.local:catalog/v1` (basic catalog plus `Rank` and `Recommendation`), strict validation through `@a2ui/web_core` 0.17, and a lazily loaded `@a2ui/react` pane. Its findings:
  - A2UI runs under vc's CSP.
  - It costs about 580 kB, loaded lazily.
  - Live updates are its clearest gain.
  - Component ids must be identifiers.
  - Only an action's `context` reaches Claude.
  - Surfaces support no comments, drawing, compare or export.
  - Whether Claude writes valid surfaces on its first try is not measured yet.
- So the A2UI-in-vc question is answered. This spike covers the other half: vc in other hosts.

## Questions

1. Can vc serve a screen as an MCP App that a host renders, outside vc's own agent?
2. Does a pick come back to the agent from there with the same result shape (`choices`, `fields`, `sliders`, `comments`, `message`)?
3. Which runtime features survive a host's sandbox: picks, fields, sliders, ranks, scores, comments, Draw, tokens, viewport, recommended marks?
4. Is an A2UI surface (from #36) inside an MCP App a better carrier than HTML screens for card screens such as the triage card or debug hypotheses?
5. What would E2 proper cost: a new server process, auth, and which skills would work in hosts?

## What exists today

- vc's tools are an in-process SDK server (`createSdkMcpServer` in `src/server/screens/show-screen.ts`). No other client can reach them.
- `vc show` (`POST /api/show`) already lets a terminal put a screen in the running vc's inbox, with a token per run.
- The screen runtime (`src/runtime/`) talks to vc's pane over postMessage with its own protocol. An MCP App talks to its host over postMessage with JSON-RPC.

## Experiments

- **S0: Read the spec.**
  - Read the MCP Apps spec and the `@modelcontextprotocol/ext-apps` package (README and types from npm):
    - the tool `_meta` that names the `ui://` resource;
    - the resource MIME type;
    - the host-to-app messages (initialize, tool input and result, calling a tool, sending a message, updating model context);
    - the sandbox and CSP rules;
    - the reference host.
  - Write the answer down as a table: vc concept → MCP Apps concept.
- **S1: One screen as an MCP App.** `scripts/spike/vc-mcp-app.ts`: a stdio MCP server with one tool, `show_card({html})`, that returns a `ui://vc/card` resource.
  - That resource is the screen in vc's frame CSS, plus a small adapter. The adapter maps the runtime's Send to a host tool call (`submit_card`) or a message, carrying the same result JSON.
  - No vc server, hub or agent is involved.
- **S2: Run it in a host.**
  - The reference host from the ext-apps package, headless with Playwright, here.
  - Then a manual checklist for Claude desktop and VS Code on the user's machine: `docs/plans/real-session-checks-e2-spike.md`.
  - Use the `/vc:debug` hypotheses screen from `tests/e2e/debug-screens.ts` as the test screen: picks, a note, sliders and `data-confidence`.
- **S3: Feature table.** For each runtime feature, record works, degraded or blocked in the reference host, and the reason when not (sandbox, no `allow-same-origin`, no screenshot server for drawing crops).
- **S4: A2UI in an MCP App.** The same hypotheses card as A2UI messages in `vc.local:catalog/v1`, rendered by `@a2ui/react` inside the `ui://` resource. Compare with S1 on four measures: bundle size, what round-trips, how it looks in the host, and how easily Claude can write it.
- **S5: Write-up.**
  - Add a Findings section to this plan: the answers to Questions 1–5, the feature table, and go / no-go.
  - On go, outline the E2 plan:
    - a `vc mcp` command;
    - which skills' card screens go to hosts;
    - auth;
    - what stays vc-only (mockups, compare, Live).

## Exit criteria

- **Go:** S2 round-trips the hypotheses card in the reference host, and the result matches what vc's pane would return field by field.
- **Change course:** picks work, but comments or sliders do not. E2 then scopes to option and card screens only, or to A2UI surfaces only (S4).
- **No-go:** the reference host cannot return a result to the server, or the sandbox blocks the runtime. Then E2 is dropped and the roadmap says why.

## Security notes

- The spike server takes HTML only from its own tool call, as `show_screen` does. It serves no files and opens no port: stdio only.
- The adapter posts only to the host (`window.parent`) and checks message origin as the host spec requires.
- Nothing from the spike ships: `scripts/spike/` and its test are deleted after S5, or moved into the E2 plan's first step.

## Steps

1. S0: read the spec and package; write the concept table into this plan.
2. S1: write `scripts/spike/vc-mcp-app.ts` and the adapter.
3. S2: run the hypotheses card in the reference host under Playwright; screenshot it and look at it. Write the manual host checklist.
4. S3: fill in the feature table.
5. S4: the A2UI version of the card; compare.
6. S5: findings, go / no-go, and the E2 outline if go. Open a draft PR with the plan update and the spike code marked "spike, not for merge as is".

## Open Questions (unresolved)

1. **Keep the #36 surfaces on main?** Its PR said "not meant to merge as is", but it merged.
   Rec: keep them, marked experimental as `docs/architecture.md` already does. Decide after a real session measures how often Claude's surfaces pass the strict check on the first try.
2. **Which test screen?**
   Rec: the `/vc:debug` hypotheses card. It has picks per card, a note, sliders and confidence: the widest mix of what card screens use.
3. **Network.** The spec site and Google's A2UI repo may be blocked in this environment.
   Rec: read the spec through the npm packages' READMEs and types first. Ask for the exact hosts only if that is not enough.
4. **Real hosts.** Claude desktop and VS Code need the user's machine.
   Rec: the spike's go / no-go rests on the reference host. The real-host checklist confirms it and does not block S5.
5. **Spike code on main?**
   Rec: no. The draft PR carries it for review, then only the plan update merges, unless go makes S1 the base of E2.

## Findings

Run on 2026-12-05 against `@modelcontextprotocol/ext-apps` 2.0.4 (npm, latest) and the reference host `examples/basic-host` at the matching tag `v2.0.4`. Open questions: each Rec applied (1: #36 surfaces stay on main, untouched; 2: the hypotheses card; 3: npm first; 4: go / no-go on the reference host; 5: spike code only on the draft PR).

### S0: the spec, as read

**Sources.** `npm view @modelcontextprotocol/ext-apps`, then the package installed in a scratch folder: its README and `dist/src/*.d.ts` (`app.d.ts`, `app-bridge.d.ts`, `server/index.d.ts`, `spec.types.d.ts`). The npm package ships neither the spec text nor the reference host nor the examples; its README links all three to GitHub. So the spec (`specification/2026-01-26/apps.mdx`, "Stable") and `examples/basic-host` were read from a clone of `github.com/modelcontextprotocol/ext-apps` at tag `v2.0.4`. **No host was blocked**: registry.npmjs.org, github.com and the spec site all answered from this environment.

Quotes the design rests on (spec 2026-01-26 unless named):

- Tool link: "Tools are associated with UI resources through the `_meta.ui` field" (`resourceUri`, `visibility`). The flat `_meta["ui/resourceUri"]` "is deprecated".
- Resource: "URI MUST start with `ui://` scheme"; "`mimeType` MUST be `text/html;profile=mcp-app`"; "Content MUST be valid HTML5 document". "Host MUST use `resources/read` to fetch the referenced resource URI."
- Data in: "`ui/notifications/tool-input` - Host MUST send this notification with the complete tool arguments after the View's initialize request completes." "`ui/notifications/tool-result` … Host MUST send this notification when tool execution completes (if the View is displayed during tool execution)."
- Data out: `tools/call` through the host ("Tools with `visibility: ["app"]` are hidden from the agent but remain callable by apps"; "Host MUST reject `tools/call` requests from apps for tools that don't include "app" in visibility"); `ui/message` ("Host SHOULD add the message to the conversation context, preserving the specified role. Host MAY request user consent."); `ui/update-model-context` ("Host MAY defer sending the context to the model until the next user message").
- Transport: "MCP Apps uses JSON-RPC 2.0 over `postMessage`"; "Note that you don't need an SDK to "talk MCP" with the host". Handshake `ui/initialize` → `ui/notifications/initialized`; protocol version `2026-01-26`.
- Sandbox: "If the Host is a web page, it MUST wrap the View and communicate with it through an intermediate Sandbox proxy." "The Sandbox MUST have the following permissions: `allow-scripts`, `allow-same-origin`." Default CSP when `ui.csp` is omitted: `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none';`
- Negotiation: the client sends `capabilities.extensions["io.modelcontextprotocol/ui"].mimeTypes`; "Servers SHOULD check client capabilities before registering UI-enabled tools" and "SHOULD provide text-only fallback behavior".
- Not in the MVP ("Extensibility"): "State persistence and restoration", "Screenshot/preview generation APIs".
- Reference host (README): "There's no _supported_ host implementation in this repo (beyond the examples/basic-host example)." basic-host: a page on :8080, a sandbox proxy on :8081, the View in an inner frame with `sandbox="allow-scripts allow-same-origin allow-forms"` written with `document.write`; CSP as an HTTP header on the proxy (`script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:`, `connect-src 'self'`); it connects to servers over Streamable HTTP only; its client times a request out at 60 s (`DEFAULT_REQUEST_TIMEOUT_MSEC = 6e4` in `@modelcontextprotocol/client`).
- The 2.0.4 types carry more than the stable spec: `downloadFile`, `requestTeardown`, `createSamplingMessage` on `App` (draft spec).

**vc concept → MCP Apps concept**

| vc | MCP Apps | Note |
| --- | --- | --- |
| `show_screen({file, html})` (in-process SDK server) | a model-visible tool with `_meta.ui.resourceUri` | `show_card({html, title?, wait?})` in the spike |
| the screen document (`screenDocument`: frame.css + nonce'd runtime) | the `ui://` resource, `text/html;profile=mcp-app` | one fixed shell; the screen HTML is the tool input, not the resource |
| screen port, screen cap, CSP with no network | the host's sandbox proxy, its origin and CSP | the default CSP has no network either; inline scripts allowed |
| `ParentMsg` / runtime posts to the pane (`vc: "screen"`) | JSON-RPC over postMessage to the host | the adapter hosts the runtime in the frame; nothing of vc's protocol leaves it |
| the pane's Send (`collect` → `{...state, message}`) | `tools/call` of an app-only tool (`submit_card`) | the same object; checked with vc's `checkScreenResult` |
| `show_screen` waits for Send | the tool call stays open until `submit_card` | works only inside the host's request timeout |
| `wait: false`; the answer arrives as a chat message | `ui/message` (role user) | the robust path |
| pane chrome: Comment, Draw, view bar, composer note | nothing: the View draws its own | the spike's bar: note, Comment, Draw, Send |
| `restore` (picks back after reload, versions) | none ("State persistence" deferred) | vc-only for now |
| `vc show` token per run (`POST /api/show`) | stdio: the host starts the server | no port, no token |

### S1: what was built (`scripts/spike/`)

- `vc-mcp-app.ts`: an MCP server on `@modelcontextprotocol/server` 2.4 with the ext-apps `registerAppTool` / `registerAppResource` helpers. stdio by default, `--http <port>` (127.0.0.1) for the reference host. Tools: `show_card` (model, `ui://vc/card`), `submit_card` (app only), `show_surface_card` (S4, `ui://vc/a2ui-card`). `submit_card` runs vc's own `checkScreenResult`; `show_surface_card` runs vc's own strict `checkMessages`. A Send finds its waiting call by a hash of the card's html, so no id has to reach the View.
- `card-view.ts` (3.8 kB minified): the adapter. A hand-written JSON-RPC client (no SDK; the ext-apps `App` class bundles to 233 kB, 60 kB gzip), the screen put into `#vc-screen` from `tool-input`, vc's runtime (`dist/runtime/runtime.js`, unchanged) installed on it with its auto-start turned off by shadowing `window` (its only `window` use is that guard), a bar with a note, Comment, Draw and Send. Messages count only from `window.parent`, and after the first answer only from the origin that answered.
- `run-host.ts`: the one Playwright script. It also starts the stdio server and checks it as a client would, and it runs the same clicks in vc's own pane (`tests/e2e/harness.ts`) to compare results. `setup-host.sh` builds the reference host; `build.ts` bundles the two Views.
- The ui resource for the HTML card is 52 kB (17 kB gzip): frame.css 10.6 kB, runtime 34.8 kB, adapter 3.8 kB.

### S2: the hypotheses card in the reference host

`npx tsx scripts/spike/run-host.ts`: 34 checks pass (screenshots `scripts/spike/out/s2-*.png`, looked at). The card renders as in vc's pane: three cards, sliders, the Recommended tag, the verdict row on one line, the comment marker on h3. With `wait: true` the host shows the card while `show_card` is still open ("Loading result…"); Send answers it with `{status: "sent", file, result}`.

**Field by field**, the host's result against vc's pane after the same clicks (h1 Probe, h2 Rule out with a note, h3 likelihood 2, a comment on h3's heading): `choices`, `comments`, `confidence`, `fields`, `labels`, `message`, `ranks`, `recommended`, `sliders` are all equal (`scripts/spike/out/s2-results.json`). **This meets the go criterion.**

Also checked: over stdio the tool lists `_meta.ui.resourceUri = ui://vc/card` and `submit_card` lists `visibility: ["app"]`; the resource is `text/html;profile=mcp-app`; `submit_card` refuses a malformed result.

`--timeout-check`: a waiting `show_card` left for 65 s. The host's client gives up at 60 s ("Request timed out") and sends `tool-cancelled`; the View then sends its answer with `ui/message` instead, and it arrives. So in this host a waiting call only works if the user answers within a minute.

### S3: runtime features in the reference host

The probe screen (`run-host.ts`, `PROBE`) adds a rank, a scored option, a drawn box and a token; its result is compared with vc's pane in the same way (`s3-results.json`, `s3-*.png`).

| Feature | Host | Why, when not "works" |
| --- | --- | --- |
| Picks (`data-choice`) | works | equal to vc |
| Fields (named inputs) | works | equal |
| Sliders | works | equal |
| Recommended marks, `data-confidence` | works | `recommended`, `confidence`, `labels` equal |
| Ranks (`data-rank`, keyboard move) | works | equal |
| Scores (`data-criteria`) | works | equal |
| Comments | works, degraded look | `comments` equal. The host sizes the frame to the card's full height, so the runtime's fixed comment list sits at the top of the card, not in view |
| Draw | degraded | shape, note and `elements` come back; `width` is the frame's. No cropped image: vc crops in `show_screen`'s tool layer with a headless shot of the screen URL, and the spike server has no screen URL. It could render the html itself (a Chrome in the server) |
| Tokens (`<style data-tokens>`) | degraded | the runtime applies and reports them (equal to vc when set), but the host has no view bar; the View would need its own token panel |
| Viewport presets, Dark | blocked here | the host owns the width (`containerDimensions`); the frame has no dark look. Host theme variables (76 sent) are not mapped onto vc's tokens in the spike |
| Accept recommended | not wired | the runtime supports it; the adapter would add a button |
| Keys C, D, B/W/A, Z | works | the runtime's own key handler, inside the frame |
| Restore (reload, `-v2` carry-over) | blocked | no host state for a View ("State persistence" is deferred in the spec) |
| Sandbox: inline runtime, no `allow-same-origin` assumption | works | basic-host grants `allow-same-origin` and `'unsafe-inline'` (the spec's default CSP also allows inline scripts); nothing in the runtime needs network |

One fix was needed in the adapter, not the runtime: in Draw (and Edit) mode the runtime swallows every click in the document in the capture phase. vc's Send is outside the frame; in a host it is inside, so the adapter takes its bar's clicks at the window first.

### S4: the same card as A2UI in an MCP App

`hypotheses-a2ui.ts`: the card as A2UI v1.0 messages in `vc.local:catalog/v1` (Recommendation, three `Card`s with `Slider`s, a chips `ChoicePicker` and a `TextField`, a Send `Button` whose context binds `/h1`..`/h3`), rendered by `a2ui-view.tsx` with vc's own catalog code and `ChatMarkdown`. Screenshot `s4-host-a2ui.png`, looked at.

| Measure | HTML card (S1) | A2UI card (S4) |
| --- | --- | --- |
| Bundle in the ui resource | 52 kB (17 kB gzip) | 862 kB (235 kB gzip): React, the A2UI core and renderer, markdown |
| What round-trips | vc's result shape, checked by `checkScreenResult`: choices, fields, sliders, ranks, scores, comments, drawings, recommended, confidence, labels | only the Button's `context`, in whatever shape Claude bound it (here `{h1: {likelihood, cost, verdict, note}, ...}`); no comments, drawings, scores, recommended or confidence; the skill would have to read a new shape |
| Look in the host | as in vc | usable but worse: the For / Against / Probe lines run together (the hard breaks are lost), the Recommendation's reason shows raw backticks (not markdown), small chips, slider values set apart from their labels |
| How easily Claude writes it | the markup the skills already teach (`_shared/cards.md`) | not measured with a model. Written by hand with the catalog open, the first version failed vc's strict check (`Text.variant` takes only `caption` or `body`). Size is a wash: 4.5 kB of JSON against 5.0 kB of HTML for the same card |

A2UI's clearest gain in #36, live updates (`update_surface`), has no path here: a View gets one tool's input and result, and a server cannot push to it; the View would have to poll an app-only tool. **For card screens, HTML screens are the better carrier.**

### Answers

1. **Can vc serve a screen as an MCP App that a host renders, outside vc's agent?** Yes. A stdio (or HTTP) server with one model tool and one app-only tool serves vc's screen markup in a fixed `ui://vc/card` shell; the reference host renders it with vc's runtime unchanged. No vc server, hub or agent runs.
2. **Does a pick come back with the same result shape?** Yes, field for field for the hypotheses card, and for ranks, scores, comments and tokens on the probe. Drawings come back without the crop image. The path back needs a change: a waiting `show_card` holds only until the host's request timeout (60 s in the reference host), so the answer should travel as `ui/message`, with the waiting call as a bonus where a host allows it.
3. **Which features survive the sandbox?** All of the runtime's inputs (table above). Degraded: comments' list position, drawings (no crop), tokens (no panel). Blocked: viewport presets and dark, restore across reloads and versions.
4. **Is A2UI a better carrier for card screens?** No. About 14 times the bytes (gzip), a result shape the skills do not read, a poorer look, a schema that failed on the first hand-written try, and its live-update gain does not reach a View.
5. **What would E2 cost?** A new process, `vc mcp`, over stdio: no port, no token, no auth (the host starts it as the user). About 200 lines of server and 200 of View, both in the spike. It reuses `checkScreenResult`, `dist/runtime` and `frame.css` as they are. The skills that would work in hosts are the card skills: `api` (its cards; its build contract stays vc-only), `debug`, `explain`, `onboard`, `perf`, `postmortem`, `schema`, `testgap`, `triage`, `upgrade`. Their SKILL.md files name `show_screen`, so they need wording for the host's tool name. What vc's tools add around a screen (records, decisions log, crops, versions) needs its own tools or stays vc-only.

### Verdict: go

The exit criterion for go is met: S2 round-trips the hypotheses card in the reference host, and the result matches vc's pane field by field. Two things from "change course" apply as scope, not as a change of direction: the answer travels as `ui/message` (not a held tool call), and E2 covers card screens (option and card skills), not mockups. Claude desktop and VS Code are not checked yet (`real-session-checks-e2-spike.md`); a failure there changes E2's first step, not this verdict, as Rec 4 says.

### E2 outline

1. **`vc mcp`**: `scripts/spike/vc-mcp-app.ts` as `src/server/mcp/` with a `vc mcp` command (stdio only). Tools: `show_screen`-like `show_card` (wait off by default; the answer as `ui/message`), app-only `submit_card`, `save_skill_record` / `read_skill_record` over the same `.visual-companion` folder as vc. Register UI tools only when the client lists `io.modelcontextprotocol/ui` (spec "Server Behavior"), with a text fallback that says to open vc.
2. **The View**: `card-view.ts` as `src/runtime/mcp-app.ts`, built with the runtime. Add Accept recommended, the host's theme variables mapped onto vc's tokens, a dark frame, and the comment list placed in view.
3. **Skills**: the ten card skills above learn the host's tool name and the message path (the answer arrives as the next user message). Mockups, compare, Live, contracts and the pane's versions stay vc-only, and those skills (`redesign`, `suggest`, `api`'s contract) say so in a host.
4. **Auth**: none for stdio. An HTTP mode, if ever, needs the per-run token `vc show` already uses.
5. **Optional**: when vc is running, `vc mcp` could also put the card in vc's inbox (`POST /api/show`), so the user answers in whichever is open.
6. **Real hosts first**: run `real-session-checks-e2-spike.md` before step 1; its timeout and `ui/message` results set the default for `wait`.

### Spike code

`scripts/spike/` holds its own `package.json` (ext-apps 2.0.4, `@modelcontextprotocol/server` and `client` 2.4.0, `node` 2.1.2) and is excluded from the root `tsconfig.json`; `npx tsc -p scripts/spike/tsconfig.json` checks it. To rerun: `npm run build && (cd scripts/spike && npm install) && npx tsx scripts/spike/build.ts && scripts/spike/setup-host.sh && npx tsx scripts/spike/run-host.ts`. Per Rec 5 it is not for main: on go, step 1 of E2 moves it into `src/`.
