# vc cards

This server (`vc mcp`, Visual Companion) shows cards: small HTML screens the user answers inline in this chat with picks, fields and sliders, then **Send to Claude**. Use a card when the user gives a verdict on each item of a list, or picks between options with real trade-offs; use plain chat for text questions.

## show_card

`show_card({file, html})` shows a card and returns `{status: "shown", file}` at once. When the user presses Send, their answer arrives as their next chat message: `My answer to the card <file>:` and a JSON block `{choices, fields, ranks, sliders, comments: [{selector, note}], message, labels, recommended, confidence?, scores?, drawings?}`. `message` is the user's note and is as binding as a chat message. `theme: "dark"` means the user saw the card in a dark host. Stop after showing a card and wait for that message; don't guess the answer.

`show_card({file, html, wait: true})` holds the call until Send and returns `{status: "sent", file, result}` with the same result. Hosts end long calls (often after a minute); the answer then still arrives as a chat message. Use it only for a quick pick.

When vc runs for this project, each card also waits in vc's inbox, and the user may answer it there instead: the answer reaches you the same way (a `wait: true` result then says `answeredIn: "vc"`).

Use a new file name for every card (`triage-42.html`, then `triage-42-v2.html`); names are never reused. Every answer is also logged in the repository's vc folder (`decisions.md`), so vc itself and `vc decisions` see it.

## Markup

Write a fragment: no `<html>`, no `<script>`, no `onclick`, no external images, fonts or links (the card has no network). The card wraps it in vc's frame and handles every input itself.

- Choices: elements with `data-choice="<value>"` inside `.options` or `.cards`. One pick per container; add `data-multiselect` to the container for many. Option markup: `<div class="option" data-choice="a"><div class="letter">A</div><div class="content"><h3>Title</h3><p>Description</p></div></div>`. Choices come back as one flat list, so give every value its own name (`h1-probe`, `h2-probe`).
- Form fields: native `<input name>`, `<select name>`, `<textarea name>`. They come back in `fields`.
- Sliders: `<input type="range" name min max value>`; they come back in `sliders`.
- Rank: `<ol data-rank="<name>"><li data-item="<value>">First</li>…</ol>`; the order comes back in `ranks[<name>]`.
- Scoring: `data-criteria="Effort, Fit"` on an `.options` container gives each option a rating row per criterion; they come back in `scores`.
- Comments and drawings: the user can comment on any element (Comment, or the C key) or drag a box (Draw, or D). Give important regions an `id` so comments name them. A drawing comes back as its box, its note and the elements it covers (`elements`), without an image of the area: read those elements in your html.
- Frame classes: `.options`, `.option`, `.cards`, `.card`, `.section`, `.label`, `.subtitle`. Prefix every class you define (`wf-`) and set explicit colours on your own wrappers. In a dark host the card turns dark and `<html>` gets `vc-theme-dark`: style your own colours for it (`.vc-theme-dark .wf-card { … }`) or use vc's tokens (`var(--bg-secondary)`, `var(--text-primary)`, `var(--border)`).

## Every card that asks for a choice carries a recommendation

Put it at the top: `<div class="recommend"><b>My recommendation: B.</b> Why, in two or three sentences, and what it costs.</div>`, and mark that option's title with `<span class="recommended" data-confidence="high|medium|low">Recommended</span>`. The answer carries `recommended` and `confidence` back. A card with a recommendation and no sliders, ranks or required fields offers **Accept recommended**: the user takes it in one click, and the answer says `acceptedDefault: true`.

## Item cards

For a verdict per item (hypotheses, review threads, moves): one `<section id="<p><k>">` per item, each with its own `.options` holding that item's verdicts (`data-choice="<p><k>-<verdict>"`) and a `<textarea name="<p><k>-note">`. At most 15 items per card.

## Skills, records and decisions

This server also offers vc's skills as prompts (`debug`, `explain`, `onboard`, `perf`, `postmortem`, `schema`, `suggest`, `testgap`, `triage`, `upgrade`): the user picks one in this host's prompt menu, and its text says how it runs here. `redesign` and `api` run only in vc's own app.

`save_skill_record({skill, slug, markdown})` saves a skill's notes for a later run; `read_skill_record({skill, slug})` reads the repository's latest one, whether vc or a host saved it. `why({path, line?})` names the decision records (`docs/decisions/`) that own a file: call it before you change a file a record may own.
