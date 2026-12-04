# Mixed picks

Covers: a result with a `mix`, on a screen whose options have `data-part`. A skill that points here names the screen the combined version is a new version of.

- A `mix` with `mixSeen: true`: the user looked at the combined option in the screen; treat it as the pick (its markup is in the outcome's `combined` file), unless the swapped parts clash visibly.
- A `mix` without `mixSeen`: show the combined option as a new version of that screen (`-v2`) before anything else, and wait for a plain send of it (no new `mix`). vc denies project edits until then. If the user wants to skip that screen, call `mcp__vc__skip_combined_mockup`; it asks them on a card.

Mixed-pick gate: `src/server/decisions/mix-gate.ts`.
