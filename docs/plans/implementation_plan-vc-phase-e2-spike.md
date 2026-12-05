# Plan: E2 spike, vc screens in other hosts (MCP Apps)

## Status

Planned. Not run. A spike: it answers questions and ships no feature. Timebox: 2 days.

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
