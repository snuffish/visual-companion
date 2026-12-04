---
name: suggest
description: Answer an open decision in vc's pane as two to four option cards the user picks, scores, mixes or comments on, with one recommendation grounded in the project's code, then go on from the pick. Use for /vc:suggest, "how should I do X?", "which approach would you pick?", "is there a better way to do this?", an open design or plan choice, or a plan file's open questions.
argument-hint: <question, or a plan file>
---

# /vc:suggest: an open decision as scored options

The user asked how to do something, or named a plan file. With no arguments, ask in chat which decision, and wait for the answer. Take each decision through the steps below. Step 3 is one screen (`mcp__vc__show_screen`), and it ends when the user presses Send.

Edit no project file before the user has sent a pick for the decision the edit depends on.

The markup, inputs, versions and result fields are in the app prompt (sections *show_screen*, *Markup* and *Every option screen carries a recommendation*). Follow them; this skill does not repeat them.

For the look of one page, use `/vc:redesign`. To map or move code, use `/vc:explain`.

## Steps

0. **Frame.**
   - Restate the question as one decision: "Choose how to X, given Y, optimising for Z." When the user did not say what matters most, infer it from the context and say what you assumed; do not wait on it. Use it as the screen's title.
   - A plan file: take its open questions as the decisions, one screen each, in the plan's order. Judging the plan itself (its gaps and risks) is not part of this skill.
   - Read `decisions.md` (beside `results.jsonl`, one folder above the screens folder). Skip a decision already picked there, and say which you skipped.
1. **Evidence.** Read only what the decision touches:
   - the existing code that already solves a similar problem, cited as `path:line`;
   - the project's rules (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`) on the topic;
   - earlier decisions on it: picks in `decisions.md`, and the records in `docs/decisions/`. Read the records' `.json` files (`status`, `topic`, `pick`, `code.files`), not their `.md`; only `active` ones bind, and `mcp__vc__why` on a file the decision touches names them (*Decision records*). When an option goes against an active record, say so on its card and that picking it supersedes that record.
2. **Options.**
   - Two to four approaches. Drop any that breaks a hard constraint. Include the user's own approach when they gave one.
   - Rank them: an existing pattern in the code first, then the project's documented convention, then the simplest, then the easiest to undo. Recommend the first, unless a fact you can cite rules it out.
   - With only one viable approach, say so in chat with the reason, and show no screen.
3. **Screen** (`suggest-<slug>.html`, where `<slug>` names the decision).
   - Above the recommendation block, a four-line how-to: pick one option; rate it on the rating rows; take a part from another option with its "Use this …" button (name the parts), when the screen has parts; then Send.
   - The recommendation block, and the recommended option marked (*Every option screen carries a recommendation*).
   - One `.option` per approach, all in one `.options` container. Each card holds: what it is, in one line; the precedent (`path:line`) or "no precedent in the code"; the trade-offs as a short list; when it would win instead.
   - `data-criteria` on the container with two to four criteria that separate these options (for example "Effort, Risk, Reversibility, Fit").
   - `data-part` only when the options are built from parts the user could combine (for example `storage`, `api`, `rollout`), with the same part names in every option. Leave parts out when the options are whole alternatives.
   - One decision per screen: choices come back as one flat list, so a second decision gets its own screen.
4. **Result.**
   - A pick: state it in chat with the screen's file name (*Ending a visual step*). When the user's scores rank another option above their pick, say so in one line.
   - Scores without a pick and no verdict: ask with AskUserQuestion which option to go on with, the highest-scored one first.
   - A `mix` with `mixSeen: true`: the user looked at the combined option in the screen; treat it as the pick (its markup is in the outcome's `combined` file), unless the swapped parts clash visibly.
   - A `mix` without `mixSeen`: show the combined option as `suggest-<slug>-v2.html` and wait for a plain send of it. vc denies project edits until then. If the user wants to skip that screen, call `mcp__vc__skip_combined_mockup`; it asks them on a card.
   - A comment or message asking for a change or another option: show a new version of the screen with it.
   - A `defer` or `delegate` verdict: list the decision in chat as open, and build nothing that depends on it.
5. **Go on.**
   - The question came up inside a task the user asked for: continue that task with the pick.
   - A question on its own: give three to seven next steps for the pick in chat (the files, and how the result is checked), and stop. Building it is a separate request.
   - A plan file with more open questions: go to the next decision at step 0.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__skip_combined_mockup`, `mcp__vc__why` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Ending a visual step*, *Decision records* (`src/server/agent/prompt.md`).
- Record fields: `src/server/decisions/records.ts` (`DecisionRecord`).
- Scores and parts in one container: `src/runtime/inputs.ts` (scoring matrix, mix and match). Pinned in `tests/runtime/mix.test.ts`, "scores and a mix come back together".
- Choices as one flat list: `src/runtime/inputs.ts`, `choices`.
- Mixed-pick gate: `src/server/decisions/mix-gate.ts`.
