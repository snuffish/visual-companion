import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { basename } from "node:path";
import type { ClientMsg, RecordSummary, SkillRecordSummary } from "../../shared/protocol.js";
import { sessionRecords } from "../decisions/skill-records.js";
import type { Contract } from "../decisions/contract.js";
import { repoRoot, supersedeTarget } from "../decisions/decision-record.js";
import { inRecordsDir, loadRecords, RECORDS_DIR, type FoundRecord } from "../decisions/records.js";
import { replyError, type HubCore } from "./hub-core.js";
import type { Client } from "./hub-types.js";

/** Screen ids the screen listener serves a record's mockup copy under (read-only, no runtime). */
export const RECORD_SCREEN = /^record-(\d{4})$/;

/** A skill record's id in the Decisions tab: `skill:<skill>/<slug>`. */
export const SKILL_RECORD_ID = /^skill:([a-z0-9-]{1,40})\/([a-z0-9-]{1,40})$/;

/** This session's skill records, newest first. */
function skillSummaries(core: HubCore): (SkillRecordSummary & { markdown: string })[] {
  return sessionRecords(core.opts.files)
    .map((r) => ({ id: `skill:${r.skill}/${r.slug}`, skill: r.skill, slug: r.slug, file: basename(r.path), saved: new Date(r.timestamp).toISOString(), markdown: r.markdown }))
    .reverse();
}

export function summarize(f: FoundRecord): RecordSummary {
  const base = { id: f.id, topic: null, date: null, screen: null, files: [], pick: null, supersedes: null, supersededBy: null, revoked: null, hasMockup: false };
  if (f.kind === "legacy") return { ...base, status: "legacy", title: f.title };
  if (f.kind === "invalid") return { ...base, status: "invalid", title: `${f.id}-${f.slug}`, error: f.error };
  const r = f.record;
  const p = r.pick;
  return {
    id: r.id,
    status: r.status,
    title: `${r.id}. ${r.mockup.screen.replace(/\.html$/, "")}`,
    topic: r.topic,
    date: r.date,
    screen: r.mockup.screen,
    files: r.code.files,
    pick: p && p.choices.length ? p.choices.map((c) => p.labels?.[c] ?? c).join(", ") : null,
    supersedes: r.supersedes ?? null,
    supersededBy: r.supersededBy ?? null,
    revoked: r.revoked?.reason ?? null,
    hasMockup: Boolean(r.mockup.path),
  };
}

/**
 * The History panel's Decisions tab: the records of the session folder's repository, a record's
 * Markdown, and its mockup copy for the screen listener. Also tells the contract chip which record a
 * save would supersede.
 */
export class RecordsView {
  /** The repository of the session folder, once known; follows a switch to another folder. */
  private root: string | null = null;

  constructor(private core: HubCore) {}

  hasRoot(): boolean {
    return this.root !== null;
  }

  /** The session moved (a switch): the repository is looked up again when next needed. */
  forgetRoot(): void {
    this.root = null;
  }

  async refreshRoot(): Promise<string> {
    const { repoRoot: find, context } = this.core.opts;
    this.root = await (find ?? repoRoot)(context.cwd);
    return this.root;
  }

  async answer(client: Client, msg: ClientMsg): Promise<void> {
    try {
      const root = await this.refreshRoot();
      if (msg.type === "list-records") {
        const skillRecords = skillSummaries(this.core).map(({ markdown: _md, ...s }) => s);
        client.send({ type: "records", root, records: loadRecords(root).map(summarize).reverse(), skillRecords });
      } else if (msg.type === "open-record" && typeof msg.id === "string" && SKILL_RECORD_ID.test(msg.id)) {
        const r = skillSummaries(this.core).find((s) => s.id === msg.id);
        if (!r) throw new Error("That skill record is not in this session.");
        client.send({ type: "record", id: r.id, md: r.markdown, mockupUrl: null });
      } else if (msg.type === "open-record") {
        const id = typeof msg.id === "string" && /^\d{4}$/.test(msg.id) ? msg.id : null;
        const f = id ? loadRecords(root).find((r) => r.id === id) : undefined;
        if (!f) throw new Error("That decision record is not in this repository.");
        const md = f.md ? readFileSync(join(root, RECORDS_DIR, f.md), "utf8") : "";
        const hasMockup = f.kind === "json" && Boolean(f.record.mockup.path);
        client.send({ type: "record", id: f.id, md, mockupUrl: hasMockup ? this.core.opts.screenUrl(`record-${f.id}`) : null });
      }
    } catch (e) {
      replyError(client, e);
    }
  }

  /** A record's mockup copy and the folder its `files/` are in, for the screen listener; null when there is none. */
  mockup(screenId: string): { html: string; dir: string } | null {
    const m = RECORD_SCREEN.exec(screenId);
    if (!m || !this.root) return null;
    const f = loadRecords(this.root).find((r) => r.id === m[1]);
    if (f?.kind !== "json" || !f.record.mockup.path) return null;
    const path = inRecordsDir(this.root, f.record.mockup.path);
    if (!path) return null;
    try {
      return { html: readFileSync(path, "utf8"), dir: join(dirname(path), "files") };
    } catch {
      return null;
    }
  }

  /** The record Save to repo would supersede for this contract, or null. */
  supersedes(c: Contract): string | null {
    if (!this.root || c.state !== "approved" || c.recorded) return null;
    try {
      return supersedeTarget(this.root, c)?.id ?? null;
    } catch {
      return null;
    }
  }
}
