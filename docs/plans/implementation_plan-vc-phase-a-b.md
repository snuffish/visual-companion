# vc next phase: A (groundwork) + B (screens without a turn)

**Status:** built, A1–A4 and B1–B5, on branch `claude/visual-companion-roadmap-gm4702`, draft PR #15. Open questions went with each Rec. Not checked against a live Claude session (no token in the build container): the prompt and skill changes are read-only checked; everything else runs in the e2e harness and the screenshot script with a fake agent. Deviations are under "Changes made while building".
**Inputs:** roadmap from this session (themes 1–6). Code read at `7be4036`.

## Goal

Most screen tweaks stop costing a Claude turn. A first makes that cheap to add.

## Phase A: groundwork (behavior unchanged)

### A1. Result-field registry

Today one result field touches ~8 files by hand:
- `src/shared/protocol.ts:3` `ScreenResult`, `:72` `CarriedState`
- `src/server/session/caps.ts:35` `checkScreenResult`
- `src/server/screens/show-screen.ts:143` carry-over
- `src/runtime/index.ts:20` `summarize`, `:80` `state`
- `src/server/decisions/decisions.ts:87-119`, `export.ts:76-107`, `decision-record.ts:51-55`

Do:
- New `src/shared/result-fields.ts`: one descriptor per optional field (mix, scores, drawings, verdict, …).
- Descriptor: `name`, `check(raw)`, `carries`, `summary(v)`, `logLines(v)`, `exportHtml(v)`.
- `caps.ts`, carry-over, `summarize`, decisions, export, record iterate the registry.
- Core fields (choices, fields, ranks, sliders, comments, message) stay explicit.
- No import of server code from shared; renderers taking `esc` stay server-side via a second map.

Done when:
- existing tests pass unchanged
- a dummy field needs one file + a test

### A2. Split `src/server/session/hub.ts` (799 lines)

- `ScreenController`: screen-submit/event, restore, `answerRestored`, diff, save-decision (`:465-555`, `:693-712`).
- `SettingsController`: models, effort, mode (`:242-326`).
- `SessionSwitcher`: resume, history, reset, rewind, continueFrom (`:326-455`, `:633`).
- `Hub` keeps clients, broadcast, cards, `submit`, the `handle` switch as dispatch only.
- Target: `hub.ts` < 350 lines. `tests/server/session/hub.test.ts` passes untouched.

### A3. One home for tool semantics

- `show-screen.ts` tool `DESCRIPTION`s and `src/server/agent/prompt.md` repeat result-field docs.
- Keep field docs in `prompt.md`; descriptions point to it. Plugin load test still green.

### A4. Docs hygiene

- Run `npm run docs:screenshots`; look at each image; check `scripts/screenshots.ts:397` selector still matches.
- `docs/guide.md:41,44`, `docs/skills.md:72-73`: name the key as `<kbd>`-style text, not "Comment (C)".

## Phase B: screens without a turn

### B1. Combined mix shown locally

Now: mix → Send → Claude turn → `-v2` → Send again (`mix-gate.ts`).

- Runtime: "Show combined" on the pick's option swaps in each mixed `[data-part]` clone (`inputs.ts:107-150`).
- Result gets `mixSeen: true` when Send happens while combined view is on (registry field from A1).
- `mix-gate.ts`: a `mixSeen` line clears the pending mix, like `mix-waived`.
- Server saves the combined DOM as `content/<file>-combined.html` for records and export.
- `prompt.md`: `mixSeen` means build directly; still make a `-v2` when parts clash visibly.
- Tests: `tests/runtime/mix.test.ts` (swap, undo, restore), mix-gate unit, one e2e.

### B2. Direct text edits

- Pane button **Edit** with `<Kbd>` E (screen scope only, per CLAUDE.md).
- Edit mode: elements Claude marks `data-editable` (or all text leaves under `.option`?) become `contenteditable`.
- Result field `edits: [{selector, choice?, before, after}]`, capped like comments.
- Carry-over: edits re-apply on the next version when the selector still matches.
- Claude treats edits as exact copy; contract rows must use them.
- `summarize`: "2 edits". Export shows before → after.

### B3. Tokens, viewport and theme controls

- Claude declares tokens: `<style data-tokens>` custom properties with `/* color|length|font */` hints.
- Pane **Tokens** panel: color input, number+unit, font select; sets vars live in the frame.
- Result field `tokens: {"--accent": "#2a6"}`; carries over; contract `look` rows cite them.
- Viewport presets 360 / 768 / 1280 / fit in the pane bar; frame width only.
- Theme toggle adds `vc-theme-dark` on the frame root; `prompt.md` asks Claude to style it.
- Drawings already record `width`; result also records `viewport` and `theme` when not default.

### B4. Screens that do not block

- `show_screen` gains `wait: false`: returns `{status: "shown", file}` at once.
- Broker keeps it open with the restored-screen path: Send → `answerRestored` → chat message (`hub.ts:552`).
- New tool `update_screen({file, html})`: replaces an open screen in place, keeps picks, no new version.
- Use cases: progress board during a build, live contract checklist, subagent dashboard later (phase D).
- Still one open screen at a time; queue is phase D.
- Answer while a turn runs: queued by `agent.send`; verify ordering in a hub test.

### B5. Docs and prompt

- `prompt.md`: when to use B1–B4; `docs/guide.md` sections; screenshots for Edit, Tokens, combined mix.
- Each B item ships with a headless-Chrome screenshot check per CLAUDE.md.

## Rollout

- One PR per item: A1 → A2 → A3/A4 → B1 → B2 → B3 → B4.
- Each green on `npm run typecheck`, `npm test`, build + `test:e2e`.
- B1 first in B: smallest, removes a full round trip from every `/vc:redesign` and `/vc:suggest` mix.

## Steps
1. A1: add `result-fields.ts`, move mix/scores/drawings/verdict/labels/recommended onto it; tests green.
2. A2: extract `ScreenController`, `SettingsController`, `SessionSwitcher` from `hub.ts`; tests green.
3. A3: dedupe tool descriptions into `prompt.md`.
4. A4: reshoot screenshots, fix doc key labels, check screenshot selectors.
5. B1: runtime combined view, `mixSeen` field, gate clears, combined HTML saved, prompt + tests + e2e.
6. B2: Edit mode, `edits` field, carry-over, prompt, screenshot check.
7. B3: tokens panel, viewport presets, theme toggle, `tokens`/`viewport`/`theme` fields, prompt.
8. B4: `wait: false`, `update_screen`, hub ordering test, prompt.
9. B5: guide sections and screenshots for each; README line.

## Open Questions (unresolved)
1. B1: is a literal DOM swap good enough to skip Claude's `-v2`? Rec: yes, with prompt rule "re-render if parts clash".
2. B2: editable scope, opt-in `data-editable` or all text in options? Rec: opt-in; predictable selectors, no accidental edits.
3. B4: allow `wait: false` in skills, or only free use? Rec: free use first; skills keep blocking steps.
4. A2: also split `src/web/App.tsx` (593 lines) now? Rec: no; only if B3's panel lands there.
5. Shell writes bypass the mix gate (`sed`, heredocs). Fix in A? Rec: no; keep documented, revisit with `vc check` (phase C).

## Changes made while building

- **A1.** `labels` and `recommended` stay explicit, not registry fields: every renderer uses them to name options, and `followedRecommendation` is computed from `recommended` by the server. The registry holds mix, verdict, drawings, scores. Renderers take `esc`/image helpers as an `HtmlKit` argument, so no second server-side map is needed: a new field is one entry in `src/shared/result-fields.ts` plus a test. Renderer order differs per output (decisions.md vs export), so descriptors return slotted parts (`item`/`table`, `item`/`block`/`tail`, summary `pick`/`end`). The decision record keeps leaving the verdict out (`inRecord: false`). The checks first came along with the summaries into the runtime bundle (+9 kB); after B5 each field's `names` and `summary` moved into a separate `FIELD_VIEWS` map in the same file, which is all the runtime reads, so the bundle carries 1 kB of it (runtime 42 → 34 kB).
- **A2.** `reset` stays in `Hub`: it resets the Hub's own state. To get under 350 lines, three more pieces left `hub.ts`: `ChatController` (send, `!` commands, agent chunks), `Tabs` (connections and the grace timer) and `AgentStatus` (auth, usage, commands, subagents). Types moved to `hub-types.ts` and are re-exported from `hub.ts`; controllers see the Hub through `HubCore` (`hub-core.ts`). `Hub.exportSession`, `Hub.runBash` and `Hub.clientCount` had no callers outside the Hub and were dropped.
- **A4.** The `scripts/screenshots.ts:397` selector was indeed stale (`▭ Draw (D)`; the key is a `<Kbd>` now), and so were Pen and Arrow; they match the label exactly now. Reshooting showed the top bar running off the right edge whenever a contract chip is shown: the generic `.done` class of the handover page (padding 18px 22px) also styled `.contract-step.done`. It is `.handover-done` now. `skill-explain.png` wrapped the pane header in draw mode with a long file name (so before); fixed after B5: Draw's Box/Pen/Arrow tools moved to the view row, the file name truncates first, and only then do the actions wrap, right-aligned.
- **B1.** The combined markup is copied from the screen as Claude wrote it (a copy of the root taken before the runtime decorates it), not from the live DOM, so the saved `<file>-combined.html` has no runtime elements. It travels as `combined` on `screen-submit`, not inside the result, so it stays out of `results.jsonl`, drafts and the `left-for-cli` event. `mixSeen` is set only while every mixed part found a place in the pick; a part the pick has no slot for leaves it unset and the gate as before. A changed pick turns the view off. The `/vc:redesign` and `/vc:suggest` skills skip the `-v2` round on `mixSeen`. The export lists the combined view after its screen.
- **B2.** Opt-in `data-editable` (open question 2). Edit mode uses `contenteditable="plaintext-only"`, so no markup gets in. A space typed into an editable `<button>` or `<a>` was swallowed by the browser (Space presses the button); the runtime types it itself there. In Edit mode clicks pick, press and follow nothing. The Edit button shows only when the screen has editable text (the frame says so). The runtime now titles every option the registry fields name (`namedChoices`), so new fields get labels without runtime changes. Carried edits replace the new version's text where the selector still matches, as planned; an edit Claude already applied is a no-op and drops out of the result.
- **B3.** The view controls sit in a slim row under the pane header (`Fit 360 768 1280`, `☾ Dark`, `◆ Tokens`), not in the header itself, which already wraps in Draw mode. The Tokens panel is its own component (`src/web/panes/TokensPanel.tsx`), so `App.tsx` was not split (open question 4). Token declarations are parsed from `<style data-tokens>` as `--name: value; /* kind */`; a value with `;`, braces or `<>` is refused in the runtime and the server, so a token cannot smuggle in CSS. Tokens carry to the next version; viewport and theme are kept by the pane from screen to screen and recorded in each result, so they do not need to carry. The frame's own classes keep their light look in Dark; the screen styles `.vc-theme-dark` itself.
- **B4.** `wait: false` reuses the restored-screen path as planned (the broker's `restoredId`), with its own message text ("…which you showed with `wait: false`") and the combined path when there is one. Stop leaves a screen no tool call waits for open (a board is not part of the turn); Back to CLI, a switch, a lost tab and a newer screen still close it. `update_screen` rewrites the open screen's file and bumps a `rev` on the same card; the pane reloads the frame and puts the picks back from its draft, as after a page reload. It works on a blocking screen too. Ordering: an answer sent mid-turn becomes a queued turn (`Agent.send`); in the chat it lands after the text the turn has streamed so far, and anything the turn streams in a later message lands after it, as for any chat message sent mid-turn (hub test pins the first part). Skills keep blocking screens (open question 3).
- **B5.** Guide sections for Show combined, Edit, Width and Dark, Tokens and "Screens that do not wait"; `skills.md` and the two skills say a `mixSeen` pick needs no `-v2`; three new images (`mix-combined.png`, `edit.png`, `tokens.png`); all images reshot for the new view row. No image for a non-blocking screen: it looks like any other screen.
