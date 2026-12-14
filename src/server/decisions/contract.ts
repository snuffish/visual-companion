import { z } from "zod";
import { CAPS, type Asker, type ContractState, type ContractStatus } from "../../shared/protocol.js";
import type { SessionFiles } from "../session/session-files.js";
import { contractFile } from "../session/session-store.js";
import type { ScreenBroker } from "../screens/show-screen.js";
import { escapeHtml } from "../util/escape-html.js";

/** Rows per contract: two fields each (agreed toggle, change note) stay within the 50-field screen cap. */
export const CONTRACT_MAX_ROWS = 24;

/** Screen file names vc generates itself; show_screen may not use them. */
export const GENERATED_SCREEN = /^(contract|compare)-/;

const SCREEN_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.html$/;

/** One element of the agreed mockup. Strict: a row cannot carry `state`, `approved` or any other key. */
export const ContractRowSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "id: letters, digits, - and _, at most 40"),
  region: z.string().min(1).max(CAPS.label),
  label: z.string().max(CAPS.label),
  look: z.string().min(1).max(CAPS.label),
  content: z.string().max(CAPS.label),
  lines: z.number().int().min(0).max(1000),
  replaces: z.string().max(CAPS.label),
  selector: z.string().min(1).max(CAPS.label).optional(),
});
export type ContractRow = z.infer<typeof ContractRowSchema>;

/** A record topic: what the decision is about, shared by the records that supersede each other. */
export const TOPIC = /^[a-z0-9][a-z0-9-]{0,59}$/;

export const ContractInputSchema = z.strictObject({
  screen: z.string(),
  rows: z.array(ContractRowSchema).min(1).max(CONTRACT_MAX_ROWS),
  topic: z.string().regex(TOPIC, "topic: lower-case letters, digits and -, at most 60").optional(),
  supersedes: z.string().regex(/^\d{1,4}$/, "supersedes: a record number such as 0003").optional(),
});

export type ContractRowState = ContractRow & { agreed: boolean; note: string };

/** The server's record of a contract. `state` and `reminded` are never taken from model input. */
export type Contract = {
  screen: string;
  version: number;
  state: ContractState;
  reminded: boolean;
  /** The generated screen the user last answered. */
  file: string;
  rows: ContractRowState[];
  updatedAt: number;
  /** The Claude Code session it was saved in, so a fork or resume of that session finds it. */
  session?: string | null;
  /** Where "Save to repo" wrote its decision record, relative to the repository root. */
  recorded?: string;
  /** HEAD when the user agreed the contract (null outside git): the build's changes are counted from here. */
  agreedHead?: string | null;
  /** Files Claude's edit tools wrote while the contract was agreed and not yet approved (absolute paths). */
  edited?: string[];
  /** The record topic Claude named; else the mockup's stem without `-vN`. */
  topic?: string;
  /** The record number Claude said this build replaces; else Save to repo looks for one by topic. */
  supersedes?: string;
};

/** Most edited files a contract keeps; the record also reads the git diff. */
const MAX_EDITED = 500;

const ORDER: ContractState[] = ["proposed", "agreed", "built", "compared", "approved"];

/** Contracts of this app session, one per mockup screen, saved as `contract-<stem>.json` beside results.jsonl. */
export class ContractStore {
  private byScreen = new Map<string, Contract>();
  private active: string | null = null;
  /** The decision record a save of an approved contract would supersede (set by the Hub). */
  supersedeHint: (c: Contract) => string | null = () => null;

  constructor(
    private files: SessionFiles,
    private onChange: (status: ContractStatus | null) => void = () => {},
  ) {}

  get(screen: string): Contract | null {
    return this.byScreen.get(screen) ?? null;
  }

  /** Every contract of this session, oldest change first. */
  all(): Contract[] {
    return [...this.byScreen.values()].sort((a, b) => a.updatedAt - b.updatedAt);
  }

  /** The contract the header chip shows: the one answered last. */
  current(): Contract | null {
    return this.active ? this.get(this.active) : null;
  }

  status(): ContractStatus | null {
    const c = this.current();
    if (!c) return null;
    const status: ContractStatus = { screen: c.screen, state: c.state, rows: c.rows.length, open: c.rows.filter((r) => !r.agreed).length };
    if (c.recorded) status.recorded = c.recorded;
    const supersedes = c.state === "approved" && !c.recorded ? this.supersedeHint(c) : null;
    if (supersedes) status.supersedes = supersedes;
    return status;
  }

  save(c: Contract): void {
    const saved = { ...c, session: this.files.session ?? c.session ?? null };
    this.byScreen.set(c.screen, saved);
    this.active = c.screen;
    this.files.writeJson(contractFile(c.screen), saved);
    this.onChange(this.status());
  }

  /**
   * Contracts from earlier runs of the session this run continues: the chip and the Stop hook pick up
   * where they left off. The one updated last is the active one.
   */
  load(contracts: Contract[]): void {
    for (const c of contracts) {
      const have = this.byScreen.get(c.screen);
      if (!have || have.updatedAt < c.updatedAt) this.byScreen.set(c.screen, c);
    }
    const latest = [...this.byScreen.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    this.active = latest?.screen ?? null;
    this.onChange(this.status());
  }

  /** Moves a contract forward to `state`; never backward. Returns whether it moved. */
  advance(screen: string, state: ContractState): boolean {
    const c = this.get(screen);
    if (!c || ORDER.indexOf(state) <= ORDER.indexOf(c.state)) return false;
    if (c.state === "proposed") return false;
    this.save({ ...c, state, updatedAt: Date.now() });
    return true;
  }

  /**
   * Code was written after the active contract was agreed: it moves to built, and the file is kept
   * for the decision record (until the build is approved).
   */
  markBuilt(path: string | null = null): void {
    const c = this.current();
    if (!c || (c.state !== "agreed" && c.state !== "built" && c.state !== "compared")) return;
    const edited = c.edited ?? [];
    const add = path && !edited.includes(path) && edited.length < MAX_EDITED;
    if (c.state === "agreed") this.save({ ...c, state: "built", updatedAt: Date.now(), ...(add ? { edited: [...edited, path] } : {}) });
    else if (add) this.save({ ...c, edited: [...edited, path] });
  }

  /** A new session: the chip starts empty. Saved contracts stay on disk. */
  clear(): void {
    this.active = null;
    this.byScreen.clear();
    this.onChange(null);
  }

  /**
   * The Stop hook: once per contract, a turn that ends with the contract agreed or built but not
   * compared is sent back with a reminder. A second stop in a row (`stop_hook_active`) is let through,
   * and so is any stop while no tab is open to compare in.
   */
  stopCheck(input: { stop_hook_active?: boolean }, tabOpen: boolean): { decision?: "block"; reason?: string } {
    const c = this.current();
    if (input.stop_hook_active || !tabOpen || !c || c.reminded) return {};
    if (c.state !== "agreed" && c.state !== "built") return {};
    this.save({ ...c, reminded: true });
    return {
      decision: "block",
      reason:
        `The build contract for ${c.screen} is ${c.state} but has no approved Compare. ` +
        "If you built it, run the Compare step now and end with the user's approval. " +
        "If you have not built it yet, say so in one line and end the turn.",
    };
  }
}

/** The generated contract screen: one row per element, an "OK" switch (`r<i>`) and a change note (`r<i>-note`). */
export function renderContract(screen: string, rows: ContractRow[]): string {
  const cell = (s: string | number) => `<td>${escapeHtml(String(s))}</td>`;
  const body = rows
    .map(
      (r, i) =>
        `<tr>${cell(i + 1)}${cell(r.region)}<td><b>${escapeHtml(r.label)}</b></td>${cell(r.look)}${cell(r.content)}${cell(r.lines)}${cell(r.replaces)}` +
        `<td><input type="checkbox" role="switch" name="r${i}" checked aria-label="Row ${i + 1} OK"></td>` +
        `<td><input class="cx-note" name="r${i}-note" placeholder="What to change" aria-label="Row ${i + 1} change"></td></tr>`,
    )
    .join("\n");
  return `<style>
.cx-contract{width:100%;border-collapse:collapse;font-size:13px;background:#fff;color:#1d1d1f}
.cx-contract th,.cx-contract td{border-bottom:1px solid #e5e5ea;padding:6px 8px;text-align:left;vertical-align:top}
.cx-contract th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#6e6e73}
.cx-note{width:100%;min-width:140px}
</style>
<div class="section">
<h2>Build contract</h2>
<p class="subtitle">Mockup: <b>${escapeHtml(screen)}</b>. Each row is one element the build must match. Switch a row off and say what to change, then Send. All rows on means agreed.</p>
<table class="cx-contract">
<thead><tr><th>#</th><th>Region</th><th>Label</th><th>Look</th><th>Content</th><th>Lines</th><th>Replaces</th><th>OK</th><th>Change</th></tr></thead>
<tbody>
${body}
</tbody>
</table>
</div>`;
}

export type ContractToolResult =
  | { status: "sent"; file: string; contract: { screen: string; state: ContractState; rows: { id: string; label: string; agreed: boolean; note: string }[] }; message: string }
  | { status: "superseded" | "cancelled"; file: string; contract: { screen: string; state: ContractState } | null };

const zodMessage = (e: z.ZodError) =>
  e.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
    .join("; ");

/** submit_contract: checks the rows, shows them as a screen and stores what the user agreed. */
export async function submitContract(
  broker: ScreenBroker,
  store: ContractStore,
  files: SessionFiles,
  raw: unknown,
  opts: { head?: () => Promise<string | null>; asker?: Asker } = {},
): Promise<ContractToolResult> {
  const parsed = ContractInputSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`The contract is malformed: ${zodMessage(parsed.error)}`);
  const { screen, rows, topic, supersedes } = parsed.data;
  if (!SCREEN_FILE.test(screen) || GENERATED_SCREEN.test(screen)) throw new Error(`screen must be the file name of a mockup you showed, got "${screen}"`);
  if (!broker.history().some((s) => s.file === screen)) throw new Error(`${screen} has not been shown in this session; show the mockup with show_screen first`);
  const ids = new Set(rows.map((r) => r.id));
  if (ids.size !== rows.length) throw new Error("row ids must be unique");

  const stem = screen.replace(/\.html$/, "").slice(0, 60);
  let n = 1;
  while (files.hasScreen(`contract-${stem}-${n}.html`)) n++;
  const file = `contract-${stem}-${n}.html`;
  const outcome = await broker.show(file, renderContract(screen, rows), undefined, { asker: opts.asker });
  const before = store.get(screen);
  if (outcome.status !== "sent") return { status: outcome.status, file, contract: before ? { screen, state: before.state } : null };

  // Merged by row index into the rows the server holds; any other field in the result is ignored.
  const f = outcome.result.fields;
  const merged: ContractRowState[] = rows.map((r, i) => ({ ...r, agreed: f[`r${i}`] === "true", note: (f[`r${i}-note`] ?? "").trim() }));
  const state: ContractState = merged.every((r) => r.agreed) ? "agreed" : "proposed";
  // The build is counted from the commit the contract was agreed at.
  const agreedHead = state === "agreed" ? await (opts.head ?? (async () => null))().catch(() => null) : null;
  store.save({
    screen,
    version: (before?.version ?? 0) + 1,
    state,
    reminded: false,
    file,
    rows: merged,
    updatedAt: Date.now(),
    ...(state === "agreed" ? { agreedHead } : {}),
    ...(topic ? { topic } : before?.topic ? { topic: before.topic } : {}),
    ...(supersedes ? { supersedes: supersedes.padStart(4, "0") } : before?.supersedes ? { supersedes: before.supersedes } : {}),
  });
  return {
    status: "sent",
    file,
    contract: { screen, state, rows: merged.map((r) => ({ id: r.id, label: r.label, agreed: r.agreed, note: r.note })) },
    message: outcome.result.message,
  };
}
