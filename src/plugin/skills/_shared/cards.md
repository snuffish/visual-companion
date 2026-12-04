# Item cards

Covers: one card per item when the user gives a verdict on each item of a list (moves, review threads, hypotheses, probes). A skill that points here names its prefix `<p>` and its verdicts.

## Ids

- `<k>` is the item's place in the list, from 1. It never changes between versions of a page (`-v2`), so picks and comments carried over land on the same card.
- Card: `id="<p><k>"` (`m1`, `t3`, `h2`).
- Each card is its own `.options` container with the skill's verdicts, and the recommended one marked (*Every option screen carries a recommendation*). Give each card its own choice values (`data-choice="m1-do"`, `m1-change`, `m1-drop`): choices come back as one flat list, so every value names its card.
- A note field per card (`<textarea name="<p><k>-note">`, unless the skill names its own field), for what a **Change** verdict should be, or what the user adds.

## Page

- At most 15 cards per page: 15 choice groups and 15 fields stay under vc's 50 entries per list (`CAPS.entries`).
- A card with no pick takes the recommended one: say so in chat.

Choices as one flat list of values: `src/runtime/inputs.ts`, `select` and `choices`. 50 entries per list: `src/shared/protocol.ts`, `CAPS`.
