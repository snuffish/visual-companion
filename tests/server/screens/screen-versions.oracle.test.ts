/*
This oracle owns the screen version chain: which earlier screen a newly shown screen continues (its
`replaces`, and the picks carried over from it), how a screen name reads as a name and a version, and
the next-version names vc tells Claude to use. It owns `src/shared/screen-versions.ts`, the taken-name
suggestion in `SessionFiles.newScreenPath`, the mix gate's deny reason and `topicOf`.

```ts
show("layout-v3.html") // → after layout.html, layout-v2.html: replaces layout-v2.html, carries its sent picks
show("palette.html", "colors.html") // → replaces colors.html, when colors.html was shown
show("layout-v2.html") // → when taken: refused, and the error suggests a free layout-vN.html, N > 2
onBeforeEdit(edit) // → after a mixed pick on layout-v2.html: denied, asks for `layout-v3.html` (or the next free one)
versionOf("layout-v7.html") // → { stem: "layout", version: 7 }; topicOf → "layout"
```

What carries over from the earlier screen (the message, mixed-in parts, `carried` on comments, a screen
never sent) is checked by the examples in screen-versions.test.ts.

The chain is easy to break from the outside: when `layout-v2.html` is taken, appending `-v2` gives
`layout-v2-v2.html`, which reads as a new name (`layout-v2`) at version 2. It continues nothing, so
the user's picks and comments do not come back, and its decision-record topic is `layout-v2`.

A screen's name is a stem and a version: `<stem>.html` is version 1, `<stem>-v<n>.html` is version n.
A valid screen name is a letter or digit, then letters, digits, `-` and `_`, 81 characters at most,
then `.html` (decision by Snuffish (GitHub snuffish), 2026-12-05: the rule in session-files.ts is the
intended one). The chain is the shown screens of one stem ordered by version. `replaces` overrides the
chain when it names a screen already shown.

- Closest lower version. For every set of shown screens and every new name shown without `replaces`,
  the new screen continues the shown screen of the same stem with the highest version below its own,
  or nothing when there is none (docs/guide.md, "Comparing versions": "the closest earlier `-vN` of
  the same name"). A missing version in between is skipped; a higher version shown earlier is not a
  candidate. Two names can carry one version (`x.html` and `x-v1.html`, `x-v2.html` and
  `x-v02.html`): the later version continues the one shown last. A name shown again after a restart
  (each run writes to its own folder, so an earlier run's names are free) continues the earlier run's
  screen of that name. Decisions by Snuffish (GitHub snuffish), 2026-12-05.
- `replaces` wins. For every `replaces` that names a screen already shown, the new screen continues
  it; after a restart that can be the new screen's own name, an earlier run's screen. For any other
  `replaces` the closest-lower rule applies (screen-versions.ts, `earlierVersion`; prompt.md: "Name it
  `<name>-v2.html`, `-v3`… or pass `replaces`").
- The mix gate asks for a free next version. For every screen with a mixed pick pending, the edit gate
  denies project edits, and its reason names each mixed part with the option it came from, the lowest
  free version of the same stem above the screen's own, and `replaces` with the screen's name
  (screen-versions.ts, `nextVersion`; mix-gate.ts, `mixGateReason`). Decision by Snuffish (GitHub
  snuffish), 2026-12-05: the gate never names a screen that is already taken.
- A refused name gets a usable suggestion. For every name that is not a valid screen name
  (`my page.html`, `-lead.html`, 82 characters, no `.html`), showing it is refused and writes nothing
  (session-files.ts: "file must look like"). For every taken name (shown in this run) whose higher versions fit the
  81-character name limit, showing it is refused, and the suggested name is a valid screen name, is
  not taken, and is the same stem at a higher version (session-files.ts: "use a new name such as";
  prompt.md: "names are never reused"). Decision by Snuffish (GitHub snuffish), 2026-12-05: invalid
  names belong to this law.
- Names read back as written. For every stem and n ≥ 2, `<stem>-v<n>.html` (or `-v0<n>`) reads as that
  stem at version n, and for every stem that does not itself end in `-v<digits>`, `<stem>.html` (or
  `-v1`) reads as version 1; a decision record's topic is the stem; reading any string never throws.
  A string without `.html`, as a results log line can hold, reads as itself at version 1, so it never
  joins a screen's chain. Decisions by Snuffish (GitHub snuffish), 2026-12-05. (`pg-v2.html` is
  version 2 of `pg`, so the stem `pg-v2` starts at `pg-v2-v2.html`.)

The model builds each name from a stem and a version the history chose, so it never parses names with
production code. It predicts, per shown screen, the screen it continues and whether its picks carry
over (only from a screen the user sent); the driver shows the history through a real Hub with session
files on disk, sends most screens back with their own name as the pick and leaves some unanswered,
and records `replaces` and the carried pick, so a wrong continuation is visible both ways. For a taken
name the model predicts an allowed set (any free, valid, higher version of the stem), not one name;
for every refusal, that the screen folder is unchanged. Before each step the driver records a mixed
pick on that step's name and asks the real edit gate about a project file. A restart step starts a new
run in its own folder and resumes the session the way main.ts does (`continueFrom`, then
`restoreScreens(findScreens(…))`).

Limits. Whether an earlier run's sent picks carry over after a restart is undecided: for a screen that
continues one, only which screen it continues is checked. `-v0` and `-V2` are not generated: how they read is undecided. Versions stop at 100000, so
integer precision past 2^53 is not checked, and every taken name has a free higher version that fits;
a taken name with no room left has no usable suggestion, and what its error says is undecided. Which
mixed pick is pending (`pendingMix`) is not this oracle's: the driver asks the gate right after
recording one, so it is the latest.
*/
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { differs, oracleProperty, pass, violation, type Observation, type Verdict } from "@tanstack/oracles";
import fc from "fast-check";
import { describe } from "vitest";
import { topicOf } from "../../../src/server/decisions/records.js";
import { findScreens } from "../../../src/server/screens/screen-log.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { versionOf } from "../../../src/shared/screen-versions.js";
import { FakeClock } from "../helpers.js";

// --- histories -------------------------------------------------------------------------------------

/**
 * Valid stems: a plain word, one letter, one with `-v<digits>` inside it (not a version), 73 characters
 * (with a six-digit version the name is at the 81-character limit, session-files.ts), a prefix of
 * `layout`, uppercase with `_`, a leading digit, and one ending in `-v<digits>` (the shape of
 * `layout-v2-v2.html`). Invalid ones: a space, a leading `-`, 82 characters, a leading `_`, a `.`, a
 * `/`. Without `.html` (as a results log line can hold): `notes`, and `notes.html.bak`, which holds
 * `.html` without ending in it.
 */
const STEMS = ["layout", "a", "hdr-v2x", "p".repeat(73), "my page", "-lead", "q".repeat(82), "notes", "lay", "Q_9", "7up", "_x", "a.b", "../up", "notes.html.bak", "pg-v2"] as const;
const VALID_STEMS = [0, 1, 2, 3, 8, 9, 10, 15];
const OTHER_STEMS = [4, 5, 6, 7, 11, 12, 13, 14];
const NO_HTML = new Set([7, 14]);
/**
 * `replaces` codes: -1 none, -2 a name never shown, -3 the new screen's own name, k ≥ 0 the k-th shown screen.
 * `spelling` 1 writes the same version another way: `-v1` for version 1, `-v0<n>` for n ≥ 2.
 * `send` 0 leaves the screen unanswered: the next screen shown supersedes it.
 * `restart` 1 stops vc before this step and resumes the session: a new run, with its own folder, that
 * brings the earlier screens back.
 */
type Step = { stem: number; version: number; replaces: number; spelling: number; send: number; restart: number };
type History = Step[];

const step = fc.record({
  // Mostly valid names, so chains form; sometimes an invalid one or one without `.html`.
  stem: fc.oneof({ arbitrary: fc.constantFrom(...VALID_STEMS), weight: 8 }, { arbitrary: fc.constantFrom(...OTHER_STEMS), weight: 1 }),
  // Mostly small versions, so names repeat and chains form; sometimes a large one.
  version: fc.oneof({ arbitrary: fc.integer({ min: 1, max: 4 }), weight: 8 }, { arbitrary: fc.integer({ min: 5, max: 100000 }), weight: 1 }),
  replaces: fc.oneof({ arbitrary: fc.constant(-1), weight: 6 }, { arbitrary: fc.integer({ min: -3, max: 5 }), weight: 2 }),
  spelling: fc.oneof({ arbitrary: fc.constant(0), weight: 4 }, { arbitrary: fc.constant(1), weight: 1 }),
  send: fc.oneof({ arbitrary: fc.constant(1), weight: 4 }, { arbitrary: fc.constant(0), weight: 1 }),
  restart: fc.oneof({ arbitrary: fc.constant(0), weight: 10 }, { arbitrary: fc.constant(1), weight: 1 }),
});
const arbitrary = fc.array(step, { minLength: 1, maxLength: 12 });

type ReplacesKind = "none" | "shown" | "unknown" | "self";
type Action = { name: string; stem: string; version: number; spelling: number; send: boolean; restart: boolean; replaces?: string; replacesKind: ReplacesKind };
type Plan = Action[];

const nameOf = (stem: string, version: number, spelling = 0, ext = ".html") =>
  spelling === 1 ? `${stem}-v${version === 1 ? "1" : `0${version}`}${ext}` : version === 1 ? `${stem}${ext}` : `${stem}-v${version}${ext}`;

/**
 * A valid screen name: a letter or digit, then letters, digits, - and _, at most 81 characters before
 * `.html`. Decision by Snuffish (GitHub snuffish), 2026-12-05: session-files.ts's rule is the intended one.
 */
const VALID_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.html$/;

/** Concrete names; `replaces: k` picks among the names shown before this step (repeats and invalid names are refused, so they are not shown). */
function resolve(history: History): Plan {
  const shown: string[] = [];
  return history.map((s) => {
    const stem = STEMS[s.stem]!;
    // `pg-v2.html` is version 2 of `pg`, not version 1 of `pg-v2` (the read-back law), so that stem
    // starts at version 2 in the plain spelling.
    const version = /-v\d+$/.test(stem) && s.spelling === 0 ? Math.max(s.version, 2) : s.version;
    const name = nameOf(stem, version, s.spelling, NO_HTML.has(s.stem) ? "" : ".html");
    let replaces: string | undefined;
    let replacesKind: ReplacesKind = "none";
    if (s.replaces === -2) [replaces, replacesKind] = ["never-shown.html", "unknown"];
    else if (s.replaces === -3) [replaces, replacesKind] = [name, "self"];
    else if (s.replaces >= 0 && shown.length) [replaces, replacesKind] = [shown[s.replaces % shown.length]!, "shown"];
    if (VALID_NAME.test(name) && !shown.includes(name)) shown.push(name);
    return { name, stem, version, spelling: s.spelling, send: s.send === 1, restart: s.restart === 1, ...(replaces ? { replaces } : {}), replacesKind };
  });
}

// --- model -----------------------------------------------------------------------------------------

type ShowExpect =
  /** `carryFrom` "unchecked": it continues an earlier run's screen, and whether those picks carry over is undecided. */
  | { i: number; kind: "shown"; continues: string | null; carryFrom: string | null | "unchecked" }
  | { i: number; kind: "taken"; stem: string; above: number; taken: string[] }
  | { i: number; kind: "invalid" };
/** The mixed pick the driver records before each step: two parts, so their order and pairing show. */
const MIX = { header: "c", footer: "a" };
type MixExpect = { i: number; denied: true; parts: [string, string][]; name: string; replaces: string };
type Expected = { shows: ShowExpect[]; mixNext: MixExpect[]; reads: { i: number; stem: string; version: number; topic: string }[] };

function model(plan: Plan): Expected {
  /** Every screen shown, earlier runs' included, with the run that showed it. */
  const shown: (Action & { run: number })[] = [];
  const shows: ShowExpect[] = [];
  const mixNext: MixExpect[] = [];
  let run = 0;
  plan.forEach((a, i) => {
    if (a.restart) run++;
    // A name is taken only in this run's folder: each run writes to its own.
    const taken = shown.filter((s) => s.run === run).map((s) => s.name);
    if (VALID_NAME.test(a.name)) {
      // Asked before this step's show: the lowest version above the screen's own that is free.
      let n = a.version + 1;
      while (taken.includes(nameOf(a.stem, n))) n++;
      mixNext.push({ i, denied: true, parts: Object.entries(MIX), name: nameOf(a.stem, n), replaces: a.name });
    }
    if (!VALID_NAME.test(a.name)) {
      // Not a screen name: refused, and nothing is written.
      shows.push({ i, kind: "invalid" });
      return;
    }
    if (taken.includes(a.name)) {
      // A name is never reused in a run; any free, valid, higher version of the stem is an allowed suggestion.
      shows.push({ i, kind: "taken", stem: a.stem, above: a.version, taken });
      return;
    }
    // `replaces` naming a shown screen wins; after a restart that can be the screen's own name.
    const byReplaces = a.replaces !== undefined && shown.some((s) => s.name === a.replaces) ? a.replaces : null;
    // A name shown again after a restart continues the earlier run's screen of that name (decision, 2026-12-05).
    const again = shown.some((s) => s.name === a.name) ? a.name : null;
    // Closest lower version of the same stem among the screens shown so far; of two shown with that
    // version, the one shown last.
    const lower = shown.filter((s) => s.stem === a.stem && s.version < a.version);
    const top = Math.max(...lower.map((s) => s.version));
    const closest = lower.filter((s) => s.version === top).pop();
    const continues = byReplaces ?? again ?? closest?.name ?? null;
    // The picks carry over only from a screen the user sent; an unanswered one was superseded. From an
    // earlier run's screen, whether they carry over is undecided.
    const from = continues === null ? null : shown.filter((s) => s.name === continues).pop()!;
    const carryFrom = from === null ? null : from.run !== run ? "unchecked" : from.send ? continues : null;
    shows.push({ i, kind: "shown", continues, carryFrom });
    shown.push({ ...a, run });
  });
  return {
    shows,
    // Only a screen gets a mixed pick, so only valid names are owed the gate's answer.
    mixNext,
    // A valid name reads as the stem and version it was built from, in either spelling (`-v1` is
    // version 1, `-v0<n>` version n: the closest-lower decision); a string without `.html` reads as
    // itself at version 1 (decision, 2026-12-05). How invalid `.html` names read is not a law yet,
    // only that reading them does not throw.
    reads: plan.flatMap((a, i) => {
      if (!a.name.endsWith(".html")) return [{ i, stem: a.name, version: 1, topic: a.name }];
      return VALID_NAME.test(a.name) ? [{ i, stem: a.stem, version: a.version, topic: a.stem }] : [];
    }),
  };
}

// --- driver ----------------------------------------------------------------------------------------

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Every file in the screen folder and its bytes. */
function snapshot(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isFile()) out.set(d.name, readFileSync(join(dir, d.name), "utf8"));
  return out;
}

/** Shows the plan through a real Hub, sends each shown screen back, and records what a caller sees. */
async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void): Promise<void> {
  // The project; the artifact root sits inside it, as a repo-local cache would, so the edit gate applies.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vc-oracle-")));
  try {
    const tab: Client = { send: () => {} };
    const artifacts = join(root, ".cache", "artifacts");
    const session = "aaaaaaaa-2222-3333-4444-555555555555";
    let runs = 0;
    /**
     * A vc run in its own folder, as main.ts starts one. Resuming, it brings back the session's screens
     * as main.ts's restoreSession does. Later runs get folder names that sort first, so the folders'
     * order never carries the history by luck.
     */
    const start = (resume: boolean) => {
      const files = new SessionFiles(artifacts, `run-${99 - runs++}`);
      const hub = new Hub({ files, context: { cwd: root, forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, clock: new FakeClock() });
      hub.connect(tab);
      if (resume) {
        hub.continueFrom(session);
        hub.restoreScreens(findScreens([artifacts], session));
      }
      hub.setContext({ sessionId: session });
      return { files, hub };
    };
    let { files, hub } = start(false);
    for (const [i, a] of plan.entries()) {
      if (a.restart) ({ files, hub } = start(true));
      try {
        observe("read", { i, ...versionOf(a.name), topic: topicOf(a.name) });
      } catch (e) {
        observe("read", { i, error: errorText(e) });
      }
      // A mixed pick on this step's name, then an edit to a project file: what the gate answers.
      files.writeResult({ screen: a.name, choices: [a.name], mix: MIX });
      const gate = hub.onBeforeEdit({ toolName: "Edit", toolInput: { file_path: join(root, "src", "a.ts") } }).hookSpecificOutput as { permissionDecision?: string; permissionDecisionReason?: string } | undefined;
      const reason = gate?.permissionDecisionReason ?? "";
      observe("mix-next", {
        i,
        denied: gate?.permissionDecision === "deny",
        parts: [...reason.matchAll(/(\w[\w-]*) from `([^`]+)`/g)].map((m) => [m[1], m[2]]),
        name: /as a new version of that screen \(`([^`]+)`/.exec(reason)?.[1] ?? null,
        replaces: /pass `replaces: "([^"]+)"`/.exec(reason)?.[1] ?? null,
      });
      const before = snapshot(files.content);
      let outcome: Promise<unknown>;
      try {
        outcome = hub.screens.show(a.name, `<p>screen ${i}</p>`, a.replaces);
      } catch (e) {
        const message = errorText(e);
        observe("show", { i, refused: message });
        observe("suggest", { i, name: /use a new name such as (\S+)$/.exec(message)?.[1] ?? null });
        // What the refused show left behind: files it added (also outside the screen folder, for a name
        // like `../up.html`) and files whose bytes it changed.
        const after = snapshot(files.content);
        const added = [...after.keys()].filter((n) => !before.has(n));
        if (!before.has(a.name) && !added.includes(a.name) && existsSync(join(files.content, a.name))) added.push(a.name);
        const changed = [...before].filter(([n, bytes]) => after.get(n) !== bytes).map(([n]) => n);
        observe("written", { i, added, changed });
        continue;
      }
      const card = hub.screens.current()!;
      observe("show", { i, replaces: card.replaces ?? null, carryFrom: card.carry?.from ?? null, carried: card.carry?.state.choices ?? null });
      if (a.send) {
        hub.handle(tab, { type: "screen-submit", id: card.id, result: { choices: [a.name] } });
        await outcome;
      }
      // Unsent: the next screen shown supersedes it and settles `outcome`.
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
    const { continues: c, carryFrom: f } = e;
    const message = `${plan[e.i]!.name} should continue ${c ?? "nothing"}`;
    if (f === "unchecked") {
      // An earlier run's screen: only which screen it continues is owed.
      const g = got.value as { i: number; replaces?: unknown };
      const v = differs("show", law, { i: g.i, replaces: g.replaces }, { i: e.i, replaces: c }, `${message}, from the run before the restart`);
      if (v) return v;
      continue;
    }
    const v = differs("show", law, got.value, { i: e.i, replaces: c, carryFrom: f, carried: f ? [f] : null }, `${message}${c && !f ? ", which was never sent" : ""}`);
    if (v) return v;
  }
  return pass;
}

const CLOSEST = "closest lower version";
const REPLACES = "replaces wins";
const MIX_NEXT = "the mix gate asks for a free next version";
const SUGGEST = "a refused name gets a usable suggestion";
const READ = "names read back as written";

// --- reach (from the plan and the model) -----------------------------------------------------------

/** The screens actually shown before step `i` (refused names are not). */
const shownBefore = (plan: Plan, expected: Expected, i: number) => expected.shows.filter((s) => s.kind === "shown" && s.i < i).map((s) => plan[s.i]!);

function chainStates(plan: Plan, expected: Expected, kinds: ReplacesKind[]): string[] {
  const out = new Set<string>();
  for (const e of expected.shows) {
    const a = plan[e.i]!;
    if (e.kind !== "shown" || !kinds.includes(a.replacesKind)) continue;
    const earlier = shownBefore(plan, expected, e.i);
    if (a.replacesKind !== "none") out.add(`replaces-${a.replacesKind}`);
    if (e.continues === null) out.add("first-of-stem");
    else {
      out.add(e.carryFrom === "unchecked" ? "continues-earlier-run" : e.carryFrom ? "continues" : "continues-unsent");
      const from = earlier.find((p) => p.name === e.continues)!;
      if (from.stem === a.stem && from.version < a.version - 1) out.add("skips-missing-version");
      if (earlier.some((p) => p.stem === from.stem && p.version === from.version && p.name !== from.name)) out.add("same-version-twice");
    }
    if (earlier.some((p) => p.stem === a.stem && p.version > a.version)) out.add("higher-shown-first");
    if (/[A-Z_]/.test(a.stem) || /^[0-9]/.test(a.stem)) out.add("upper-underscore-digit");
    if (earlier.some((p) => p.stem !== a.stem && (p.stem.startsWith(a.stem) || a.stem.startsWith(p.stem)))) out.add("prefix-stem");
    if (nameLength(a.name) === 81) out.add("at-limit-name");
    if (earlier.some((p) => p.name === a.name)) out.add(a.replacesKind === "self" ? "replaces-self-after-restart" : "shown-again-after-restart");
  }
  return [...out];
}

const steps = (...s: [stem: number, version: number, replaces: number, spelling?: number, send?: number, restart?: number][]): History =>
  s.map(([stem, version, replaces, spelling = 0, send = 1, restart = 0]) => ({ stem, version, replaces, spelling, send, restart }));

const CHAIN_STATES = ["continues", "continues-unsent", "continues-earlier-run", "shown-again-after-restart", "first-of-stem", "skips-missing-version", "higher-shown-first", "same-version-twice", "upper-underscore-digit", "prefix-stem", "at-limit-name"];

/** A name's characters before `.html`. */
const nameLength = (name: string) => name.length - ".html".length;

const common = { arbitrary, runs: 40, fixedSeeds: [20261205] } as const;

describe("screen version chain", () => {
  oracleProperty({
    id: "screen-versions.closest-lower",
    law: {
      statement: `For every set of shown screens and every new name shown without replaces, the new screen continues (replaces, and carries the sent pick of) the shown screen of the same stem with the highest version below its own, or nothing when there is none; of two shown screens with that version (x.html and x-v1.html, x-v2.html and x-v02.html), the one shown last. A name shown again after a restart continues the earlier run's screen of that name.`,
      authority: `docs/guide.md, "Comparing versions" ("the closest earlier -vN of the same name"); src/shared/screen-versions.ts, earlierVersion. Decision by Snuffish (GitHub snuffish), 2026-12-05: of two shown screens with the same version, a new higher version continues the one shown last.`,
      limits: `Names spelled -v0 or -V2 are not generated; how they chain is undecided. Whether an earlier run's sent picks carry over after a restart is undecided and not checked.`,
    },
    owns: ["src/shared/screen-versions.ts#earlierVersion", "src/shared/screen-versions.ts#versionOf"],
    histories: {
      ...common,
      states: CHAIN_STATES,
      constructed: [
        { name: "gap and out of order", enters: ["continues", "first-of-stem", "skips-missing-version", "higher-shown-first"], build: (): History => steps([0, 1, -1], [0, 3, -1], [0, 2, -1]) },
        { name: "same version twice", enters: ["continues", "same-version-twice"], build: (): History => steps([1, 1, -1], [1, 1, -1, 1], [1, 2, -1], [0, 2, -1], [0, 2, -1, 1], [0, 3, -1]) },
        // Q_9, Q_9-v2, 7up (left unanswered), 7up-v2, lay, layout-v2.
        { name: "odd names and an unsent screen", enters: ["continues", "continues-unsent", "first-of-stem", "upper-underscore-digit", "prefix-stem"], build: (): History => steps([9, 1, -1], [9, 2, -1], [10, 1, -1, 0, 0], [10, 2, -1], [8, 1, -1], [0, 2, -1]) },
        // 80 characters, then 81 in both spellings.
        { name: "names at the length limit", enters: ["continues", "first-of-stem", "at-limit-name"], build: (): History => steps([3, 99999, -1], [3, 100000, -1], [3, 10000, -1, 1]) },
        // layout, layout-v2, a restart, layout again (free in the new folder), layout-v3, layout-v4.
        {
          name: "shown again after a restart",
          enters: ["continues", "continues-earlier-run", "shown-again-after-restart", "first-of-stem"],
          build: (): History => steps([0, 1, -1], [0, 2, -1], [0, 1, -1, 0, 1, 1], [0, 3, -1], [0, 4, -1]),
        },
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
      {
        name: "a name shown again continues nothing",
        law: CLOSEST,
        history: { constructed: "shown again after a restart" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 2 ? { ...o, value: { i: 2, replaces: null, carryFrom: null, carried: null } } : o)),
      },
      {
        name: "carries picks from a screen never sent",
        law: CLOSEST,
        difference: "never sent",
        history: { constructed: "odd names and an unsent screen" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 3 ? { ...o, value: { i: 3, replaces: "7up.html", carryFrom: "7up.html", carried: ["7up.html"] } } : o)),
      },
      {
        name: "refuses a name at the limit",
        law: CLOSEST,
        history: { constructed: "names at the length limit" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 1 ? { ...o, value: { i: 1, refused: "file must look like…" } } : o)),
      },
    ],
  });

  oracleProperty({
    id: "screen-versions.replaces",
    law: {
      statement: `For every replaces that names a screen already shown, the new screen continues it; after a restart that can be the new screen's own name, an earlier run's screen. For a replaces naming nothing shown, the closest-lower rule applies.`,
      authority: `src/shared/screen-versions.ts, earlierVersion; src/server/agent/prompt.md ("Name it <name>-v2.html, -v3… or pass replaces"). Decision by Snuffish (GitHub snuffish), 2026-12-05: a name shown again after a restart continues the earlier run's screen of that name.`,
      limits: `Only replaces values that are a shown name, an unknown name or the screen's own name are generated. Whether an earlier run's sent picks carry over is undecided and not checked.`,
    },
    owns: ["src/shared/screen-versions.ts#earlierVersion"],
    histories: {
      ...common,
      states: ["replaces-shown", "replaces-unknown", "replaces-self", "replaces-self-after-restart"],
      measured: CHAIN_STATES,
      constructed: [
        // …then a restart, and a.html again with replaces naming itself: the earlier run's a.html.
        { name: "each kind of replaces", enters: ["replaces-shown", "replaces-unknown", "replaces-self", "replaces-self-after-restart"], build: (): History => steps([0, 1, -1], [1, 1, -1], [1, 2, 0], [0, 2, -2], [0, 3, -3], [1, 1, -3, 0, 1, 1]) },
      ],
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
      statement: `For every screen with a mixed pick pending, the edit gate denies project edits, and its reason names each mixed part with the option it came from, the lowest free version of the same stem above the screen's own, and replaces with the screen's name.`,
      authority: `src/shared/screen-versions.ts, nextVersion ("layout.html → layout-v2.html, layout-v2.html → layout-v3.html"; "with taken, the first version up that is free"); src/server/decisions/mix-gate.ts, mixGateReason. Decision by Snuffish (GitHub snuffish), 2026-12-05: the gate never names a screen that is already taken.`,
      limits: `Only valid screen names are checked: only a screen gets a mixed pick. The pick is always the latest one recorded; which pick is pending (pendingMix) is not this law's. The reason's other sentences are not checked.`,
    },
    owns: ["src/server/decisions/mix-gate.ts#mixGateReason", "src/shared/screen-versions.ts#nextVersion", "src/server/session/screen-controller.ts#ScreenController.onBeforeEdit"],
    histories: {
      ...common,
      states: ["bare", "versioned", "next-taken"],
      // layout, layout-v2, then layout again: its next version is taken, so the gate owes layout-v3.
      constructed: [{ name: "bare, versioned, bare again", enters: ["bare", "versioned", "next-taken"], build: (): History => steps([0, 1, -1], [0, 2, -1], [0, 1, -1]) }],
    },
    resolve,
    model,
    reached: (plan, _trace, expected) => {
      const out = new Set<string>();
      for (const e of expected.mixNext) {
        const a = plan[e.i]!;
        out.add(a.version === 1 ? "bare" : "versioned");
        if (e.name !== nameOf(a.stem, a.version + 1)) out.add("next-taken");
      }
      return [...out];
    },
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
        history: { constructed: "bare, versioned, bare again" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "mix-next" && (o.value as { i: number }).i === 0 ? { ...o, value: { ...(o.value as object), name: "layout-v3.html" } } : o)),
      },
      {
        name: "names a taken version",
        law: MIX_NEXT,
        history: { constructed: "bare, versioned, bare again" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "mix-next" && (o.value as { i: number }).i === 2 ? { ...o, value: { ...(o.value as object), name: "layout-v2.html" } } : o)),
      },
      {
        name: "part and option swapped",
        law: MIX_NEXT,
        history: { constructed: "bare, versioned, bare again" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "mix-next" && (o.value as { i: number }).i === 1 ? { ...o, value: { ...(o.value as object), parts: [["c", "header"], ["a", "footer"]] } } : o)),
      },
      {
        name: "replaces names another screen",
        law: MIX_NEXT,
        history: { constructed: "bare, versioned, bare again" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "mix-next" && (o.value as { i: number }).i === 1 ? { ...o, value: { ...(o.value as object), replaces: "layout.html" } } : o)),
      },
      {
        name: "lets the edit through",
        law: MIX_NEXT,
        history: { constructed: "bare, versioned, bare again" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "mix-next" && (o.value as { i: number }).i === 0 ? { ...o, value: { i: 0, denied: false, parts: [], name: null, replaces: null } } : o)),
      },
    ],
  });

  oracleProperty({
    id: "screen-versions.taken-suggestion",
    law: {
      statement: `For every name that is not a valid screen name (letters, digits, - and _, at most 81 characters, then .html), showing it is refused and writes nothing. For every taken name (shown in this run, whose folder already holds it) whose higher versions fit the 81-character name limit, showing it is refused, and the suggested name is a valid screen name, is not taken, and is the same stem at a higher version.`,
      authority: `src/server/session/session-files.ts, SCREEN_NAME and newScreenPath ("file must look like…", "use a new name such as"); src/server/agent/prompt.md ("names are never reused", "Name it <name>-v2.html, -v3…"). Decisions by Snuffish (GitHub snuffish), 2026-12-05: invalid names belong to this law; the name rule in SCREEN_NAME is the intended one.`,
      limits: `Which free higher version is suggested is left open. Versions stop at 100000, so every taken name generated has a valid higher version (73 + 8 characters at most); a taken name with no room left is not generated and its error text is undecided. The invalid names generated are a space, a leading '-' or '_', a '.', a '/', 82 characters before .html, and no .html.`,
    },
    owns: ["src/server/session/session-files.ts#SessionFiles.newScreenPath"],
    histories: {
      ...common,
      states: ["taken-bare", "taken-versioned", "taken-with-later-version", "taken-at-limit", "invalid-name", "invalid-char", "invalid-start", "over-limit-name"],
      constructed: [
        {
          name: "reuse after later versions",
          enters: ["taken-bare", "taken-versioned", "taken-with-later-version", "invalid-name", "invalid-char", "invalid-start", "over-limit-name"],
          // Then: my page, -lead-v2, q×82, notes-v2, _x, a.b, ../up, notes.html.bak.
          build: (): History => steps([0, 1, -1], [0, 2, -1], [0, 2, -1], [0, 1, -1], [4, 1, -1], [5, 2, -1], [6, 1, -1], [7, 2, -1], [11, 1, -1], [12, 1, -1], [13, 1, -1], [14, 1, -1]),
        },
        // p×73-v100000 (81 characters) twice, then the same version in 82.
        { name: "taken at the length limit", enters: ["taken-versioned", "taken-at-limit", "invalid-name", "over-limit-name"], build: (): History => steps([3, 100000, -1], [3, 100000, -1], [3, 100000, -1, 1]) },
      ],
    },
    resolve,
    model,
    reached: (plan, _trace, expected) => {
      const out = new Set<string>();
      for (const e of expected.shows) {
        const name = plan[e.i]!.name;
        if (e.kind === "invalid") {
          out.add("invalid-name");
          if (/[^A-Za-z0-9_-]/.test(name.replace(/\.html$/, ""))) out.add("invalid-char");
          if (/^[-_]/.test(name)) out.add("invalid-start");
          if (name.endsWith(".html") && nameLength(name) > 81) out.add("over-limit-name");
        }
        if (e.kind !== "taken") continue;
        out.add(e.above === 1 ? "taken-bare" : "taken-versioned");
        if (shownBefore(plan, expected, e.i).some((p) => p.stem === e.stem && p.version > e.above)) out.add("taken-with-later-version");
        if (nameLength(name) === 81) out.add("taken-at-limit");
      }
      return [...out];
    },
    driver,
    check: (plan, trace, expected) => {
      for (const e of expected.shows) {
        if (e.kind === "shown") continue;
        const name = plan[e.i]!.name;
        const shown = one(trace, "show", e.i, SUGGEST);
        if (isVerdict(shown)) return shown;
        if (e.kind === "invalid" && !("refused" in (shown.value as object))) return violation("show", `${JSON.stringify(name)} is not a valid screen name but was shown`, SUGGEST);
        if (e.kind === "taken" && !("refused" in (shown.value as object))) return violation("show", `${name} was shown again; a shown name is never reused`, SUGGEST);
        // A refusal adds no file and changes none, the taken screen's own file included.
        const written = one(trace, "written", e.i, SUGGEST);
        if (isVerdict(written)) return written;
        const w = differs("written", SUGGEST, written.value, { i: e.i, added: [], changed: [] }, `refusing ${JSON.stringify(name)} must write nothing`);
        if (w) return w;
        if (e.kind === "invalid") continue;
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
      {
        name: "shows an invalid name",
        law: SUGGEST,
        difference: "is not a valid screen name",
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 4 ? { ...o, value: { i: 4, replaces: null, carryFrom: null, carried: null } } : o)),
      },
      {
        // The defect this oracle was written for.
        name: "appends -v2 to a taken -v2 name",
        law: SUGGEST,
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "suggest" && (o.value as { i: number }).i === 2 ? { ...o, value: { i: 2, name: "layout-v2-v2.html" } } : o)),
      },
      {
        name: "suggests no higher version",
        law: SUGGEST,
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "suggest" && (o.value as { i: number }).i === 3 ? { ...o, value: { i: 3, name: "layout-v1.html" } } : o)),
      },
      {
        name: "suggests nothing",
        law: SUGGEST,
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "suggest" && (o.value as { i: number }).i === 2 ? { ...o, value: { i: 2, name: null } } : o)),
      },
      {
        name: "shows a taken name again",
        law: SUGGEST,
        difference: "was shown again",
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "show" && (o.value as { i: number }).i === 2 ? { ...o, value: { i: 2, replaces: "layout.html", carryFrom: "layout.html", carried: ["layout.html"] } } : o)),
      },
      {
        name: "a refused invalid name leaves a file",
        law: SUGGEST,
        difference: "must write nothing",
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "written" && (o.value as { i: number }).i === 4 ? { ...o, value: { i: 4, added: ["my page.html"], changed: [] } } : o)),
      },
      {
        name: "a refused taken name rewrites the earlier screen",
        law: SUGGEST,
        difference: "must write nothing",
        history: { constructed: "reuse after later versions" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "written" && (o.value as { i: number }).i === 2 ? { ...o, value: { i: 2, added: [], changed: ["layout-v2.html"] } } : o)),
      },
    ],
  });

  oracleProperty({
    id: "screen-versions.read-back",
    law: {
      statement: `For every stem and n ≥ 2, <stem>-v<n>.html (also spelled -v0<n>) reads as that stem at version n, and for every stem that does not itself end in -v<digits>, <stem>.html (also <stem>-v1.html) reads as version 1; a string that does not end in .html reads as itself at version 1; a decision record's topic is the stem; reading any string never throws.`,
      authority: `src/shared/screen-versions.ts, versionOf ("layout-v3.html → stem layout, version 3; layout.html is version 1"); src/server/decisions/records.ts, topicOf. Decisions by Snuffish (GitHub snuffish), 2026-12-05: a string without .html (as a results log line can hold) reads as itself at version 1, so it never joins a screen's chain; x-v1 and x-v02 carry versions 1 and 2 (the closest-lower law); a stem ending in -v<digits> has no plain version 1 (pg-v2.html is version 2 of pg).`,
      limits: `Versions above 100000 are not generated. How invalid .html names read is not checked, only that reading them does not throw; -v0 and -V2 are not generated. <stem>.html for a stem ending in -v<digits> is not generated as that stem's version 1.`,
    },
    owns: ["src/shared/screen-versions.ts#versionOf", "src/server/decisions/records.ts#topicOf"],
    histories: {
      ...common,
      states: ["bare", "versioned", "multi-digit", "v-inside-stem", "stem-ends-in-version", "long-stem", "no-html", "html-inside", "spelled-v1-or-v0", "invalid-read"],
      constructed: [
        {
          name: "every name shape",
          enters: ["bare", "versioned", "multi-digit", "v-inside-stem", "stem-ends-in-version", "long-stem", "no-html", "html-inside", "spelled-v1-or-v0", "invalid-read"],
          // layout, hdr-v2x-v12, p×73-v2, notes-v2, a-v1, layout-v03, notes.html.bak-v2, my page-v2, pg-v2-v3.
          build: (): History => steps([0, 1, -1], [2, 12, -1], [3, 2, -1], [7, 2, -1], [1, 1, -1, 1], [0, 3, -1, 1], [14, 2, -1], [4, 2, -1], [15, 3, -1]),
        },
      ],
    },
    resolve,
    model,
    reached: (plan, _trace, expected) => {
      const out = new Set<string>();
      for (const { i } of expected.reads) {
        const a = plan[i]!;
        if (!a.name.endsWith(".html")) {
          out.add(a.name.includes(".html") ? "html-inside" : "no-html");
          continue;
        }
        out.add(a.version === 1 ? "bare" : "versioned");
        if (a.spelling === 1) out.add("spelled-v1-or-v0");
        if (a.version >= 10) out.add("multi-digit");
        if (/-v\d/.test(a.stem)) out.add("v-inside-stem");
        if (/-v\d+$/.test(a.stem)) out.add("stem-ends-in-version");
        if (a.stem.length > 60) out.add("long-stem");
      }
      if (plan.some((a) => a.name.endsWith(".html") && !VALID_NAME.test(a.name))) out.add("invalid-read");
      return [...out];
    },
    driver,
    check: (plan, trace, expected) => {
      // Reading never throws, whatever the string.
      for (const i of plan.keys()) {
        const got = one(trace, "read", i, READ);
        if (isVerdict(got)) return got;
        const error = (got.value as { error?: string }).error;
        if (error !== undefined) return violation("read", `reading ${JSON.stringify(plan[i]!.name)} threw: ${error}`, READ);
      }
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
      {
        name: "a name without .html joins a chain",
        law: READ,
        history: { constructed: "every name shape" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "read" && (o.value as { i: number }).i === 3 ? { ...o, value: { i: 3, stem: "notes", version: 2, topic: "notes" } } : o)),
      },
      {
        name: "a string holding .html reads as a screen",
        law: READ,
        history: { constructed: "every name shape" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "read" && (o.value as { i: number }).i === 6 ? { ...o, value: { i: 6, stem: "notes", version: 1, topic: "notes" } } : o)),
      },
      {
        name: "a leading zero changes the version",
        law: READ,
        history: { constructed: "every name shape" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "read" && (o.value as { i: number }).i === 5 ? { ...o, value: { i: 5, stem: "layout-v03", version: 1, topic: "layout-v03" } } : o)),
      },
      {
        // The defect's shape: a greedy reading takes the whole name as the stem.
        name: "a -v<n> stem swallows the version",
        law: READ,
        history: { constructed: "every name shape" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "read" && (o.value as { i: number }).i === 8 ? { ...o, value: { i: 8, stem: "pg-v2-v3", version: 1, topic: "pg-v2-v3" } } : o)),
      },
      {
        name: "reading an invalid name throws",
        law: READ,
        difference: "threw",
        history: { constructed: "every name shape" },
        corrupt: (trace) => trace.map((o) => (o.checkpoint === "read" && (o.value as { i: number }).i === 7 ? { ...o, value: { i: 7, error: "bad name" } } : o)),
      },
    ],
  });
});
