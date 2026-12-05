/*
This oracle owns the screen version chain: which earlier screen a newly shown screen continues (its
`replaces`, and the picks carried over from it), how a screen name reads as a name and a version, and
the next-version names vc tells Claude to use. It owns `src/shared/screen-versions.ts`, the taken-name
suggestion in `SessionFiles.newScreenPath`, the mix gate's deny reason and `topicOf`.

```ts
show("layout-v3.html") // → after layout.html, layout-v2.html: replaces layout-v2.html, carries its sent picks
show("palette.html", "colors.html") // → replaces colors.html, when colors.html was shown
show("layout-v2.html") // → when taken: refused, and the error suggests a free layout-vN.html, N > 2
mixGateReason({ screen: "layout-v2.html", mix }) // → asks for `layout-v3.html`
versionOf("layout-v7.html") // → { stem: "layout", version: 7 }; topicOf → "layout"
```

What carries over from the earlier screen (the message, mixed-in parts, `carried` on comments, a screen
never sent) is checked by the examples in screen-versions.test.ts.

The chain is easy to break from the outside: when `layout-v2.html` is taken, appending `-v2` gives
`layout-v2-v2.html`, which reads as a new name (`layout-v2`) at version 2. It continues nothing, so
the user's picks and comments do not come back, and its decision-record topic is `layout-v2`.

A screen's name is a stem and a version: `<stem>.html` is version 1, `<stem>-v<n>.html` is version n.
The chain is the shown screens of one stem ordered by version. `replaces` overrides the chain when it
names a screen already shown.

- Closest lower version. For every set of shown screens and every new name shown without `replaces`,
  the new screen continues the shown screen of the same stem with the highest version below its own,
  or nothing when there is none (docs/guide.md, "Comparing versions": "the closest earlier `-vN` of
  the same name"). A missing version in between is skipped; a higher version shown earlier is not a
  candidate. Two names can carry one version (`x.html` and `x-v1.html`, `x-v2.html` and
  `x-v02.html`): the later version continues the one shown last. Decision by Snuffish (GitHub
  snuffish), 2026-12-05.
- `replaces` wins. For every `replaces` that names a screen already shown, other than the new screen
  itself, the new screen continues it; for any other `replaces` the closest-lower rule applies
  (screen-versions.ts, `earlierVersion`; prompt.md: "Name it `<name>-v2.html`, `-v3`… or pass
  `replaces`").
- Mix gate names the next version. For every screen, the combined screen the mix gate asks for is
  the same stem one version up (screen-versions.ts, `nextVersion`: "`layout-v2.html` → `layout-v3.html`").
- A suggested name is usable and continues the screen. For every taken name whose higher versions fit
  the 81-character name limit, showing it is refused, and the suggested name is a valid screen name,
  is not taken, and is the same stem at a higher version (session-files.ts: "use a new name such as";
  prompt.md: "names are never reused").
- Names read back as written. For every stem and n ≥ 2, `<stem>-v<n>.html` reads as that stem at
  version n, `<stem>.html` as version 1, and a decision record's topic is the stem; reading never throws.

The model builds each name from a stem and a version the history chose, so it never parses names with
production code. It predicts, per shown screen, the screen it continues; the driver shows the history
through a real Hub with session files on disk, sends every screen back with its own name as the pick,
and records `replaces` and the carried pick, so a wrong continuation is visible both ways. For a taken
name the model predicts an allowed set (any free, valid, higher version of the stem), not one name.

Limits. `-v1` and `-v0<n>` names are generated for the chain, but how they read back is not checked,
and `-v0` and `-V2` are not generated: how they read is undecided. Versions stop at 100000, so integer precision past 2^53 is not checked. A taken
name too long to take a higher version has no usable suggestion; what its error says is undecided.
*/
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { differs, oracleProperty, pass, violation, type Observation, type Verdict } from "@tanstack/oracles";
import fc from "fast-check";
import { describe } from "vitest";
import { mixGateReason } from "../../../src/server/decisions/mix-gate.js";
import { topicOf } from "../../../src/server/decisions/records.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { versionOf } from "../../../src/shared/screen-versions.js";
import { FakeClock } from "../helpers.js";

// --- histories -------------------------------------------------------------------------------------

/**
 * Stems: a plain word, one letter, one with `-v<digits>` inside it (not a version), and one long
 * enough that a six-digit version brings the name near the 81-character limit (session-files.ts).
 */
const STEMS = ["layout", "a", "hdr-v2x", "p".repeat(73)] as const;
/**
 * `replaces` codes: -1 none, -2 a name never shown, -3 the new screen's own name, k ≥ 0 the k-th shown screen.
 * `spelling` 1 writes the same version another way: `-v1` for version 1, `-v0<n>` for n ≥ 2.
 */
type Step = { stem: number; version: number; replaces: number; spelling: number };
type History = Step[];

const step = fc.record({
  stem: fc.integer({ min: 0, max: STEMS.length - 1 }),
  // Mostly small versions, so names repeat and chains form; sometimes a large one.
  version: fc.oneof({ arbitrary: fc.integer({ min: 1, max: 4 }), weight: 8 }, { arbitrary: fc.integer({ min: 5, max: 100000 }), weight: 1 }),
  replaces: fc.oneof({ arbitrary: fc.constant(-1), weight: 6 }, { arbitrary: fc.integer({ min: -3, max: 5 }), weight: 2 }),
  spelling: fc.oneof({ arbitrary: fc.constant(0), weight: 4 }, { arbitrary: fc.constant(1), weight: 1 }),
});
const arbitrary = fc.array(step, { minLength: 1, maxLength: 10 });

type ReplacesKind = "none" | "shown" | "unknown" | "self";
type Action = { name: string; stem: string; version: number; spelling: number; replaces?: string; replacesKind: ReplacesKind };
type Plan = Action[];

const nameOf = (stem: string, version: number, spelling = 0) =>
  spelling === 1 ? `${stem}-v${version === 1 ? "1" : `0${version}`}.html` : version === 1 ? `${stem}.html` : `${stem}-v${version}.html`;

/** Concrete names; `replaces: k` picks among the names shown before this step (repeats are refused, so they are not shown). */
function resolve(history: History): Plan {
  const shown: string[] = [];
  return history.map((s) => {
    const stem = STEMS[s.stem]!;
    const name = nameOf(stem, s.version, s.spelling);
    let replaces: string | undefined;
    let replacesKind: ReplacesKind = "none";
    if (s.replaces === -2) [replaces, replacesKind] = ["never-shown.html", "unknown"];
    else if (s.replaces === -3) [replaces, replacesKind] = [name, "self"];
    else if (s.replaces >= 0 && shown.length) [replaces, replacesKind] = [shown[s.replaces % shown.length]!, "shown"];
    if (!shown.includes(name)) shown.push(name);
    return { name, stem, version: s.version, spelling: s.spelling, ...(replaces ? { replaces } : {}), replacesKind };
  });
}

// --- model -----------------------------------------------------------------------------------------

/** A valid screen name (session-files.ts: letters, digits, - and _, at most 81 characters before `.html`). */
const VALID_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.html$/;

type ShowExpect = { i: number; kind: "shown"; continues: string | null } | { i: number; kind: "taken"; stem: string; above: number; taken: string[] };
type Expected = { shows: ShowExpect[]; mixNext: { i: number; name: string }[]; reads: { i: number; stem: string; version: number; topic: string }[] };

function model(plan: Plan): Expected {
  const shown: Action[] = [];
  const shows: ShowExpect[] = [];
  plan.forEach((a, i) => {
    if (shown.some((s) => s.name === a.name)) {
      // A shown name is never reused; any free, valid, higher version of the stem is an allowed suggestion.
      shows.push({ i, kind: "taken", stem: a.stem, above: a.version, taken: shown.map((s) => s.name) });
      return;
    }
    const byReplaces = a.replaces !== undefined && a.replaces !== a.name && shown.some((s) => s.name === a.replaces) ? a.replaces : null;
    // Closest lower version of the same stem among the screens shown so far; of two shown with that
    // version, the one shown last.
    const lower = shown.filter((s) => s.stem === a.stem && s.version < a.version);
    const top = Math.max(...lower.map((s) => s.version));
    const closest = lower.filter((s) => s.version === top).pop();
    shows.push({ i, kind: "shown", continues: byReplaces ?? closest?.name ?? null });
    shown.push(a);
  });
  return {
    shows,
    mixNext: plan.map((a, i) => ({ i, name: nameOf(a.stem, a.version + 1) })),
    // How `-v1` and `-v0<n>` read is not a law yet; only the plain spellings are owed here.
    reads: plan.flatMap((a, i) => (a.spelling === 0 ? [{ i, stem: a.stem, version: a.version, topic: a.stem }] : [])),
  };
}

// --- driver ----------------------------------------------------------------------------------------

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Shows the plan through a real Hub, sends each shown screen back, and records what a caller sees. */
async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "vc-oracle-"));
  try {
    const tab: Client = { send: () => {} };
    const hub = new Hub({ files: new SessionFiles(root, "s1"), context: { cwd: root, forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, clock: new FakeClock() });
    hub.connect(tab);
    for (const [i, a] of plan.entries()) {
      try {
        observe("read", { i, ...versionOf(a.name), topic: topicOf(a.name) });
      } catch (e) {
        observe("read", { i, error: errorText(e) });
      }
      const reason = mixGateReason({ screen: a.name, mix: { header: "c" } });
      observe("mix-next", { i, name: /as a new version of that screen \(`([^`]+)`/.exec(reason)?.[1] ?? null });
      let outcome: Promise<unknown>;
      try {
        outcome = hub.screens.show(a.name, "<p>screen</p>", a.replaces);
      } catch (e) {
        const message = errorText(e);
        observe("show", { i, refused: message });
        observe("suggest", { i, name: /use a new name such as (\S+)$/.exec(message)?.[1] ?? null });
        continue;
      }
      const card = hub.screens.current()!;
      observe("show", { i, replaces: card.replaces ?? null, carryFrom: card.carry?.from ?? null, carried: card.carry?.state.choices ?? null });
      hub.handle(tab, { type: "screen-submit", id: card.id, result: { choices: [a.name] } });
      await outcome;
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// --- checks ----------------------------------------------------------------------------------------

const at = (trace: ReadonlyArray<Observation>, checkpoint: string, i: number) => trace.filter((o) => o.checkpoint === checkpoint && (o.value as { i: number }).i === i);

/** One observation per step at `checkpoint`, so a missing or doubled one is a violation, not a skip. */
function one(trace: ReadonlyArray<Observation>, checkpoint: string, i: number, law: string): { value: unknown } | Verdict {
  const found = at(trace, checkpoint, i);
  if (found.length !== 1) return violation(checkpoint, `step ${i} has ${found.length} ${checkpoint} observations, expected 1`, law);
  return { value: found[0]!.value };
}
const isVerdict = (x: { value: unknown } | Verdict): x is Verdict => "kind" in x;

function checkShows(law: string, plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected, which: (a: Action) => boolean): Verdict {
  for (const e of expected.shows) {
    if (e.kind !== "shown" || !which(plan[e.i]!)) continue;
    const got = one(trace, "show", e.i, law);
    if (isVerdict(got)) return got;
    const c = e.continues;
    const v = differs("show", law, got.value, { i: e.i, replaces: c, carryFrom: c, carried: c ? [c] : null }, `${plan[e.i]!.name} should continue ${c ?? "nothing"}`);
    if (v) return v;
  }
  return pass;
}

const CLOSEST = "closest lower version";
const REPLACES = "replaces wins";
const MIX_NEXT = "mix gate names the next version";
const SUGGEST = "a suggested name is usable and continues the screen";
const READ = "names read back as written";

// --- reach (from the plan alone) -------------------------------------------------------------------

function chainStates(plan: Plan, expected: Expected, kinds: ReplacesKind[]): string[] {
  const out = new Set<string>();
  for (const e of expected.shows) {
    const a = plan[e.i]!;
    if (e.kind !== "shown" || !kinds.includes(a.replacesKind)) continue;
    if (a.replacesKind !== "none") out.add(`replaces-${a.replacesKind}`);
    if (e.continues === null) out.add("first-of-stem");
    else {
      out.add("continues");
      const from = plan.find((p) => p.name === e.continues)!;
      if (from.stem === a.stem && from.version < a.version - 1) out.add("skips-missing-version");
      if (plan.slice(0, e.i).some((p) => p.stem === from.stem && p.version === from.version && p.name !== from.name)) out.add("same-version-twice");
    }
    if (plan.slice(0, e.i).some((p) => p.stem === a.stem && p.version > a.version)) out.add("higher-shown-first");
  }
  return [...out];
}

const steps = (...s: [stem: number, version: number, replaces: number, spelling?: number][]): History =>
  s.map(([stem, version, replaces, spelling = 0]) => ({ stem, version, replaces, spelling }));

const common = { arbitrary, runs: 40, fixedSeeds: [20261205] } as const;

describe("screen version chain", () => {
  oracleProperty({
    id: "screen-versions.closest-lower",
    law: {
      statement: `For every set of shown screens and every new name shown without replaces, the new screen continues (replaces, and carries the sent pick of) the shown screen of the same stem with the highest version below its own, or nothing when there is none; of two shown screens with that version (x.html and x-v1.html, x-v2.html and x-v02.html), the one shown last.`,
      authority: `docs/guide.md, "Comparing versions" ("the closest earlier -vN of the same name"); src/shared/screen-versions.ts, earlierVersion. Decision by Snuffish (GitHub snuffish), 2026-12-05: of two shown screens with the same version, a new higher version continues the one shown last.`,
      limits: `Names spelled -v0 or -V2 are not generated; how they chain is undecided.`,
    },
    owns: ["src/shared/screen-versions.ts#earlierVersion", "src/shared/screen-versions.ts#versionOf"],
    histories: {
      ...common,
      states: ["continues", "first-of-stem", "skips-missing-version", "higher-shown-first", "same-version-twice"],
      constructed: [
        { name: "gap and out of order", enters: ["continues", "first-of-stem", "skips-missing-version", "higher-shown-first"], build: (): History => steps([0, 1, -1], [0, 3, -1], [0, 2, -1]) },
        { name: "same version twice", enters: ["continues", "same-version-twice"], build: (): History => steps([1, 1, -1], [1, 1, -1, 1], [1, 2, -1], [0, 2, -1], [0, 2, -1, 1], [0, 3, -1]) },
      ],
    },
    resolve,
    model,
    reached: (plan, _trace, expected) => chainStates(plan, expected, ["none"]),
    driver,
    check: (plan, trace, expected) => checkShows(CLOSEST, plan, trace, expected, (a) => a.replacesKind === "none"),
    calibrations: [
      {
        name: "continues nothing",
        law: CLOSEST,
        history: { constructed: "gap and out of order" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 1 ? { ...o, value: { i: 1, replaces: null, carryFrom: null, carried: null } } : o)),
      },
      {
        name: "continues the first shown of two",
        law: CLOSEST,
        history: { constructed: "same version twice" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 5 ? { ...o, value: { i: 5, replaces: "layout-v2.html", carryFrom: "layout-v2.html", carried: ["layout-v2.html"] } } : o)),
      },
    ],
  });

  oracleProperty({
    id: "screen-versions.replaces",
    law: {
      statement: `For every replaces that names a screen already shown, other than the new screen itself, the new screen continues it; for a replaces naming nothing shown, or the new screen itself, the closest-lower rule applies.`,
      authority: `src/shared/screen-versions.ts, earlierVersion; src/server/agent/prompt.md ("Name it <name>-v2.html, -v3… or pass replaces").`,
      limits: `Only replaces values that are a shown name, an unknown name or the screen's own name are generated.`,
    },
    owns: ["src/shared/screen-versions.ts#earlierVersion"],
    histories: {
      ...common,
      states: ["replaces-shown", "replaces-unknown", "replaces-self"],
      measured: ["continues", "first-of-stem", "skips-missing-version", "higher-shown-first", "same-version-twice"],
      constructed: [{ name: "each kind of replaces", enters: ["replaces-shown", "replaces-unknown", "replaces-self"], build: (): History => steps([0, 1, -1], [1, 1, -1], [1, 2, 0], [0, 2, -2], [0, 3, -3]) }],
    },
    resolve,
    model,
    reached: (plan, _trace, expected) => chainStates(plan, expected, ["shown", "unknown", "self"]),
    driver,
    check: (plan, trace, expected) => checkShows(REPLACES, plan, trace, expected, (a) => a.replacesKind !== "none"),
    calibrations: [
      {
        name: "name rule instead of replaces",
        law: REPLACES,
        history: { constructed: "each kind of replaces" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 2 ? { ...o, value: { i: 2, replaces: "a.html", carryFrom: "a.html", carried: ["a.html"] } } : o)),
      },
    ],
  });

  oracleProperty({
    id: "screen-versions.mix-next",
    law: {
      statement: `For every screen, the combined screen the mix gate asks for is the same stem one version up.`,
      authority: `src/shared/screen-versions.ts, nextVersion ("layout.html → layout-v2.html, layout-v2.html → layout-v3.html"), used by mix-gate.ts, mixGateReason.`,
      limits: `Only the name in the deny reason is checked, not the rest of its text.`,
    },
    owns: ["src/server/decisions/mix-gate.ts#mixGateReason", "src/shared/screen-versions.ts#nextVersion"],
    histories: {
      ...common,
      states: ["bare", "versioned"],
      constructed: [{ name: "bare then versioned", enters: ["bare", "versioned"], build: (): History => steps([0, 1, -1], [0, 2, -1]) }],
    },
    resolve,
    model,
    reached: (plan) => [...new Set(plan.map((a) => (a.version === 1 ? "bare" : "versioned")))],
    driver,
    check: (plan, trace, expected) => {
      for (const e of expected.mixNext) {
        const got = one(trace, "mix-next", e.i, MIX_NEXT);
        if (isVerdict(got)) return got;
        const v = differs("mix-next", MIX_NEXT, got.value, e, `the mix gate's next version of ${plan[e.i]!.name}`);
        if (v) return v;
      }
      return pass;
    },
    calibrations: [
      {
        name: "two versions up",
        law: MIX_NEXT,
        history: { constructed: "bare then versioned" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "mix-next" && (o.value as { i: number }).i === 0 ? { ...o, value: { i: 0, name: "layout-v3.html" } } : o)),
      },
    ],
  });

  oracleProperty({
    id: "screen-versions.taken-suggestion",
    law: {
      statement: `For every taken name whose higher versions fit the 81-character name limit, showing it is refused, and the suggested name is a valid screen name, is not taken, and is the same stem at a higher version.`,
      authority: `src/server/session/session-files.ts, newScreenPath ("use a new name such as"); src/server/agent/prompt.md ("names are never reused", "Name it <name>-v2.html, -v3…").`,
      limits: `Which free higher version is suggested is left open. A taken name too long to take a higher version is not generated: its error text is undecided.`,
    },
    owns: ["src/server/session/session-files.ts#SessionFiles.newScreenPath"],
    histories: {
      ...common,
      states: ["taken-bare", "taken-versioned", "taken-with-later-version"],
      constructed: [{ name: "reuse after later versions", enters: ["taken-bare", "taken-versioned", "taken-with-later-version"], build: (): History => steps([0, 1, -1], [0, 2, -1], [0, 2, -1], [0, 1, -1]) }],
    },
    resolve,
    model,
    reached: (plan, _trace, expected) => {
      const out = new Set<string>();
      for (const e of expected.shows) {
        if (e.kind !== "taken") continue;
        out.add(e.above === 1 ? "taken-bare" : "taken-versioned");
        if (plan.slice(0, e.i).some((p) => p.stem === e.stem && p.version > e.above)) out.add("taken-with-later-version");
      }
      return [...out];
    },
    driver,
    check: (plan, trace, expected) => {
      for (const e of expected.shows) {
        if (e.kind !== "taken") continue;
        const name = plan[e.i]!.name;
        const shown = one(trace, "show", e.i, SUGGEST);
        if (isVerdict(shown)) return shown;
        if (!("refused" in (shown.value as object))) return violation("show", `${name} was shown again; a shown name is never reused`, SUGGEST);
        const got = one(trace, "suggest", e.i, SUGGEST);
        if (isVerdict(got)) return got;
        const s = (got.value as { name: string | null }).name;
        // The allowed set: <stem>-v<n>.html with n above the taken version, valid, and not shown yet.
        const m = s === null ? null : new RegExp(`^${e.stem.replace(/[-]/g, "\\-")}-v([1-9][0-9]*)\\.html$`).exec(s);
        const ok = s !== null && VALID_NAME.test(s) && !e.taken.includes(s) && m !== null && Number(m[1]) > e.above;
        if (!ok) return violation("suggest", `for taken ${name} the error suggests ${s ?? "nothing"}; owed a free, valid ${e.stem}-v<n>.html with n > ${e.above} (taken: ${e.taken.join(", ")})`, SUGGEST, { actual: s, expected: `${e.stem}-v<n>.html, n > ${e.above}, not in [${e.taken.join(", ")}]` });
      }
      return pass;
    },
    calibrations: [
      {
        name: "suggests a taken name",
        law: SUGGEST,
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "suggest" && (o.value as { i: number }).i === 3 ? { ...o, value: { i: 3, name: "layout-v2.html" } } : o)),
      },
    ],
  });

  oracleProperty({
    id: "screen-versions.read-back",
    law: {
      statement: `For every stem and n ≥ 2, <stem>-v<n>.html reads as that stem at version n and <stem>.html as version 1, a decision record's topic is the stem, and reading never throws.`,
      authority: `src/shared/screen-versions.ts, versionOf ("layout-v3.html → stem layout, version 3; layout.html is version 1"); src/server/decisions/records.ts, topicOf.`,
      limits: `Versions above 100000 and unusual spellings (-v1, -v0, -v02, -V2) are not generated.`,
    },
    owns: ["src/shared/screen-versions.ts#versionOf", "src/server/decisions/records.ts#topicOf"],
    histories: {
      ...common,
      states: ["bare", "versioned", "multi-digit", "v-inside-stem", "long-stem"],
      constructed: [{ name: "every name shape", enters: ["bare", "versioned", "multi-digit", "v-inside-stem", "long-stem"], build: (): History => steps([0, 1, -1], [2, 12, -1], [3, 2, -1]) }],
    },
    resolve,
    model,
    reached: (plan) => {
      const out = new Set<string>();
      for (const a of plan) {
        out.add(a.version === 1 ? "bare" : "versioned");
        if (a.version >= 10) out.add("multi-digit");
        if (/-v\d/.test(a.stem)) out.add("v-inside-stem");
        if (a.stem.length > 60) out.add("long-stem");
      }
      return [...out];
    },
    driver,
    check: (plan, trace, expected) => {
      for (const e of expected.reads) {
        const got = one(trace, "read", e.i, READ);
        if (isVerdict(got)) return got;
        const v = differs("read", READ, got.value, e, `${plan[e.i]!.name} reads back as stem ${e.stem}, version ${e.version}`);
        if (v) return v;
      }
      return pass;
    },
    calibrations: [
      {
        name: "topic keeps the version",
        law: READ,
        history: { constructed: "every name shape" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "read" && (o.value as { i: number }).i === 1 ? { ...o, value: { ...(o.value as object), topic: "hdr-v2x-v12" } } : o)),
      },
    ],
  });
});
