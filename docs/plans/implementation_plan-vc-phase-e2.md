# vc phase E2: vc cards in other hosts (MCP Apps)

**Status:** E2.1 and E2.2 built and merged (#39). E2.3 built and merged (#40). E2.4 built on `claude/vc-e2-spike`. The real-host checks (`real-session-checks-e2-spike.md`) are partly run (2026-12-05). In Claude desktop's Code tab a card renders and its answer reaches the chat. `wait: true` failed there: the host gives a card its html only after the call ends. `wait: true` is removed (E2.6). The Chat tab and VS Code are not checked yet.
**Inputs:** the E2 spike's Findings and E2 outline (`implementation_plan-vc-phase-e2-spike.md`, merged in #38); the spike's server and View, moved here and then deleted from `scripts/spike/`.

## Goal

- The card skills' screens (verdicts per item, picks with a recommendation) work in another MCP Apps host, such as Claude desktop or VS Code, with the same result shape vc's pane returns.
- The answers land in the same vc folder as vc's own, so `vc decisions` and a later vc session see them.
- vc-only features (mockups, compare, Live, contracts, versions) stay in vc.

## What exists today (after the spike)

- vc's tools are an in-process SDK server (`show-screen.ts`); no other client reaches them.
- The spike showed vc's screen runtime runs unchanged in a host's sandbox, and a card's result matches vc's pane field by field. A waiting tool call lives only as long as the host's request timeout (60 s in the reference host), so the answer travels as `ui/message` by default.

## E2.1 `vc mcp` (built)

- **Command:** `vc mcp [--dir <project>]`, stdio only (`src/server/cli/mcp.ts`). The host starts it as the user: no port, no token, no auth. `--dir` names the project whose vc folder logs the answers (default: the folder it starts in; Claude desktop starts servers elsewhere). It refuses to start, with the build command, when `dist/runtime/mcp-app.js` is missing.
- **Server** (`src/server/mcp/mcp-server.ts`, `@modelcontextprotocol/server` 2.4, now a direct dependency; it was already installed through `@tanstack/ai-sandbox`):
  - `show_card({file, html})`, `_meta.ui.resourceUri = ui://vc/card`. Returns `{status: "shown", file}` at once. (Built with a `wait: true` that held the call until Send; removed in E2.6.)
  - `submit_card({file, card, result})`, `visibility: ["app"]`: accepts only a card this server showed (file name plus `cardHash` of its html), once, checked with vc's `checkScreenResult`. Writes the pick line (`via: "vc mcp"`, `followedRecommendation`, `head`) and `decisions.md` before it answers; the View then sends the answer to the chat.
  - `save_skill_record` and `read_skill_record`: the same files as vc's. `read_skill_record` reads the repository's newest record of any run (`readRepoRecord`), since a host has no session lineage vc knows.
  - Each run writes into `<artifact-dir>/.visual-companion/mcp-<uuid>/` (the card under `content/`, `results.jsonl`, `decisions.md`), stamped `session: mcp-<uuid>`, so `vc decisions --all` groups it.
  - A host that does not list `io.modelcontextprotocol/ui` (spec, "Server Behavior") gets a text refusal from `show_card` that says to ask in chat or use vc.
  - `instructions` (`src/server/mcp/instructions.md`): what a host's Claude needs instead of vc's system prompt: the two answer paths and the card markup that works in a host.
- **Resource** (`src/server/mcp/card-document.ts`): one fixed shell for every card: frame.css, the screen runtime with its auto-start turned off (`runtimeWithoutAutostart`; a unit test checks the runtime's sources use `window` only in that guard), and the View. No `ui.csp`: the host's default (no network) is all a card needs.
- **View** (`src/runtime/mcp-app.ts`, built by `vite.mcp-app.config.ts` into `dist/runtime/mcp-app.js` and `.css`): the spike's adapter. Hand-written JSON-RPC (no ext-apps SDK: 4.5 kB against 233 kB), origin pinned after the first answer, the bar (note, Comment, Draw, Send, with their keys) built in script, its clicks taken at the window before the runtime's capture handler, `ui/message` when no call waits.
- **Tests:** `tests/server/mcp/mcp-server.test.ts` (tool metadata, the refusal without the extension, logging only a shown card once, records across runs, the runtime wrapper); `tests/e2e/mcp-app.e2e.ts` (the hypotheses card in a minimal host page over an in-memory client: the message path, Draw not swallowing Send, the log line); `args.test.ts`. Checked by hand: `vc mcp` from the build over real stdio lists the tools, serves the 51 kB resource and shows a card.
- **Removed:** `scripts/spike/` (still in git history at #38, `7a8f011`) and its `tsconfig.json` exclude. The reference-host run is not kept; the e2e test's host covers the protocol vc depends on.

## E2.2 The View, finished (built)

- **Accept recommended:** a bar button (with `Shift+R`, vc's pane key) on a card the runtime offers it for: a recommendation and no sliders, ranks or required fields. It sends the runtime's `accept-recommended` state, marked `acceptedDefault: true`, down the same path as Send.
- **The host's theme** (`applyHostStyles`, `src/shared/host-tokens.ts`): the spec's standard variables with a vc counterpart (backgrounds, borders, text) onto vc's frame tokens, `--font-sans` onto the card's font, one CSS value each (no `;`, braces or angle brackets). `theme: "dark"` sets the scheme and vc's own dark palette (`mcp-app.css`: tokens, and the colours frame.css fixes in light values: the recommendation box, ranks, scores, the bar); the host's variables still win. The runtime's dark view goes on too, so `vc-theme-dark` rules in a card apply and the answer says `theme: "dark"`, as with vc's Dark toggle. `host-context-changed` merges and applies live.
- **The comment list** moves into the page above the bar (two columns), since a host sizes the frame to the whole card and the runtime pins the list to its top.
- **Drawings:** no crop image; the instructions say a drawing comes back as its box, note and `elements`. Rec: keep it so until a skill in a host needs the picture (rendering would need Chrome in `vc mcp`).
- **Tests:** `tests/runtime/mcp-app.test.ts` (the variable mapping and what it refuses), a check that every mapped token exists in frame.css, and three e2e cases: Accept by button and by key, a dark host with its own variables turned light and back live, and the comment list's place. Screenshots of the light, dark and Accept cards looked at.

## E2.3 Skills in hosts (built)

- **How a host gets them: MCP prompts.** `vc mcp` registers each skill of `src/plugin/skills/` as a prompt (`/vc:<name>`, one optional `request` argument). Claude desktop and VS Code both offer MCP prompts (an attachable prompt; `/mcp.vc.<name>`), so no plugin install is needed. A Claude Code plugin was the other option: hosts other than Claude Code do not load one.
- **One source** (`src/server/mcp/skills.ts`): the prompt is built when the host asks for it, from the same `SKILL.md` and `_shared/` parts vc loads: a host preamble, the skill with `mcp__vc__*` mapped to `vc mcp`'s names (`show_screen` → `show_card`), the shared parts it names (and the parts those name) inlined once, another skill's or its own files named by their path on this machine, then the arguments. The skills themselves did not change.
- **The preamble** maps what differs: a screen is a card and its answer is the user's next message; the prompt's italic sections are this server's instructions; no live boards (`update_screen`): progress goes in chat and the board's closing question becomes a card; records and `why` are this server's tools, and `decisions.md` is skipped; no edit gate after a mix, so the skill keeps the mix rule itself; commands and files go through the host's own tools, or the user runs them and pastes the output.
- **`why`:** `vc mcp` now offers vc's `why` for the project folder (`--dir`): eight of the ten skills call it in their resume step.
- **Which skills:** `debug`, `explain`, `onboard`, `perf`, `postmortem`, `schema`, `suggest`, `testgap`, `triage`, `upgrade`. A change from the outline: `suggest` is served (its option cards, scores and parts work in a card; only vc's edit gate after a mix is missing, which the preamble covers), and `api` is vc-only, since its build contract and check board are the skill's core. `redesign` stays vc-only. Their prompts say to run them in vc.
- **Tests:** `tests/server/mcp/skills.test.ts`: every skill is classified; each host prompt has no `mcp__vc__` or `../` left, inlines each part it names once and ends with the arguments; the vc-only prompts; prompts over the protocol; the instructions name the served skills; `why` is offered only when wired.
- **Not checked:** whether Claude in a host follows a skill this way (a real-session check, `real-session-checks-e2-spike.md`, Check 8), and hosts without file or command tools (Claude desktop on its own), where the skill asks the user to run commands.

## E2.4 The card in vc's inbox too (built)

- **What:** while vc runs for the project, `show_card` also puts the card in vc's inbox, through `vc show`'s route (`vcInbox` in `src/server/cli/mcp.ts`: `runShow` on the card's saved file, the run files, the per-run token). The first answer counts, in the host or in vc. No vc, or more than one for the project: the card is only in the host, silently. `vc mcp --no-inbox` turns it off.
- **Answered in vc:** vc logs the pick in its own session (a `vc show` line), so `vc mcp` writes nothing for it. The card learns it by asking: the server cannot push to a card, so the View calls the app-only `card_status` every 2.5 s while vc holds a copy, and not at all once the server says it holds none. The first card to ask after the answer sends it to the chat (`ui/message`), once; the card then says "Answered in vc." and takes no more input. A Send here a moment after answering in vc takes vc's answer instead of failing.
- **Answered here:** `submit_card` withdraws vc's copy (it aborts `vc show`'s request, and vc cancels the screen as the caller's gone).
- **Tests:** unit cases with a stand-in inbox (answered in vc and delivered once, withdrawn when answered here, no vc, no inbox), and an e2e case with the harness's real vc: a card answered in vc's pane reaches the host's chat and the host card says so; a card answered in the host leaves vc's inbox.
- **Risk, not checked:** a host may ask the user to approve the card's own tool calls (the spec lets it). Then `card_status`'s polling would be a prompt every 2.5 s. Real-session Check 9 looks; if a host does, the fix is `--no-inbox` for that host, or polling only on a click.

## E2.5 Real hosts

Run `real-session-checks-e2-spike.md` (E2.3 started without it, by the user's choice). Check 2 decides whether a host gets E2 at all (it must list `io.modelcontextprotocol/ui`).

## E2.6 No waiting call (built)

- **Why:** Claude desktop's Code tab gives a card its html (`tool-input`) only after `show_card` returns.
  - A call held until Send showed "Waiting for the card…" until the call ended (Check 3).
  - Claude Code moved the open call to the background instead of ending it.
  - The reference host ends calls at 60 s. No host checked held a waiting card usefully.
- **What:** `wait` is gone from `show_card`; it always returns `{status: "shown"}` at once.
  - A leftover `wait: true` is dropped by the schema, not refused.
  - `submit_card` answers `{ok: true}`; the View always sends the answer as `ui/message`.
  - An answer in vc reaches the chat through `card_status`, as before.
- **Tests:** a unit case that the schema has only `file` and `html` and a `wait: true` call returns at once. The e2e cases that used it now check the chat message.

## Security notes

- stdio only: no listener, nothing for another process or page to reach.
- HTML comes only from the `show_card` call, as `show_screen`'s does; the resource is fixed. The card runs in the host's sandbox with no network.
- `submit_card` accepts only a card this server showed, once, under vc's result caps; anything else changes nothing on disk.
- The View posts only to its parent, and after the first answer accepts messages only from that origin.

## Open Questions (unresolved)

1. **A host that renders MCP Apps but does not list the extension.** E2.1 follows the spec and refuses. Rec: keep it until Check 2 shows a host that does this; then add a `vc mcp --ui` override, not a guess.
2. **Which records a host reads.** E2.1 reads the repository's newest record of any run, vc's or a host's. Rec: keep it; a skill's slug already scopes a record to its subject.
