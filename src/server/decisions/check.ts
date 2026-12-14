import { existsSync } from "node:fs";
import { inRecordsDir, loadRecords, RECORDS_DIR, type FoundRecord, type JsonRecord } from "./records.js";
import { gitLines, isRefArg } from "../util/git.js";

// `vc check`: decision records against the code, for CI. Runs without Claude or a token.
// Static mode (always): every record is valid, its mockup copy is there, supersede links point both
// ways; with `--base`, files the diff changes that an active record owns are warnings. Live mode
// (`--url`, check-live.ts) shoots each active record's mockup and page again.

export type Finding = {
  level: "error" | "warning";
  /** The record it is about, when there is one. */
  record: string | null;
  /** A file in the repository, relative to its root, for annotations. */
  file: string | null;
  message: string;
};

export type CheckReport = {
  /** 0 ok, 1 drift (an error, or a warning with `--fail-on warn`), 2 setup error. */
  code: 0 | 1 | 2;
  findings: Finding[];
  records: { active: number; superseded: number; revoked: number; legacy: number; invalid: number };
  /** Files `--base` found changed. */
  changed: string[] | null;
  base: string | null;
  live?: import("./check-live.js").LiveRecord[];
  /** Set when the check could not run (code 2). */
  setupError?: string;
};

export type CheckOptions = {
  base?: string | null;
  only?: string[] | null;
  failOnWarn?: boolean;
  git?: (root: string, args: string[]) => Promise<string[] | null>;
};

export class SetupError extends Error {}

const recordFile = (f: FoundRecord) => `${RECORDS_DIR.split("\\").join("/")}/${f.kind === "legacy" ? f.md : f.json}`;

/** Files the working tree changes since the merge base of `base` and HEAD: the branch's commits and what is not committed. */
export async function changedSinceBase(root: string, base: string, git = gitLines): Promise<string[]> {
  // git would read a base starting with - as an option (--output=…), not a commit.
  if (!isRefArg(base)) throw new SetupError(`--base ${base}: not a branch, tag or commit.`);
  const mb = (await git(root, ["merge-base", base, "HEAD"]))?.[0];
  if (!mb) throw new SetupError(`--base ${base}: git cannot find it or a common ancestor with HEAD (fetch it first, e.g. git fetch origin ${base.replace(/^origin\//, "")}).`);
  const diff = await git(root, ["diff", "--name-only", "--no-renames", mb, "--"]);
  const untracked = (await git(root, ["ls-files", "--others", "--exclude-standard"])) ?? [];
  if (diff === null) throw new SetupError(`git diff against ${mb} failed.`);
  return [...new Set([...diff, ...untracked])].sort();
}

/** Static checks of the records themselves. */
export function checkRecords(root: string, found: FoundRecord[]): Finding[] {
  const out: Finding[] = [];
  const byId = new Map(found.map((f) => [f.id, f]));
  const dupes = new Set(found.map((f) => f.id).filter((id, i, all) => all.indexOf(id) !== i));
  for (const id of dupes) out.push({ level: "error", record: id, file: null, message: `Two records use number ${id}; renumber one.` });
  for (const f of found) {
    if (f.kind === "invalid") {
      out.push({ level: "error", record: f.id, file: recordFile(f), message: `Record ${f.id} is not valid: ${f.error}` });
      continue;
    }
    if (f.kind === "legacy") continue;
    const r = f.record;
    if (!f.md) out.push({ level: "warning", record: r.id, file: recordFile(f), message: `Record ${r.id} has no .md beside its JSON.` });
    const mockup = r.mockup.path ? inRecordsDir(root, r.mockup.path) : null;
    if (r.mockup.path && !mockup) {
      out.push({ level: "error", record: r.id, file: recordFile(f), message: `Record ${r.id}: its mockup path ${r.mockup.path} leaves ${RECORDS_DIR}.` });
    } else if (mockup && !existsSync(mockup)) {
      out.push({ level: "error", record: r.id, file: recordFile(f), message: `Record ${r.id}: its mockup copy ${RECORDS_DIR}/${r.mockup.path} is missing. Commit the folder beside the record.` });
    }
    if (r.supersedes) {
      const old = byId.get(r.supersedes);
      if (!old) out.push({ level: "error", record: r.id, file: recordFile(f), message: `Record ${r.id} supersedes ${r.supersedes}, which does not exist.` });
      else if (old.kind === "json" && old.record.supersededBy !== r.id) {
        out.push({ level: "error", record: r.id, file: recordFile(old), message: `Record ${r.id} supersedes ${old.id}, but ${old.id} is not marked superseded by ${r.id}.` });
      }
    }
    if (r.supersededBy) {
      const next = byId.get(r.supersededBy);
      if (!next) out.push({ level: "error", record: r.id, file: recordFile(f), message: `Record ${r.id} is superseded by ${r.supersededBy}, which does not exist.` });
      else if (next.kind === "json" && next.record.supersedes !== r.id) {
        out.push({ level: "error", record: r.id, file: recordFile(f), message: `Record ${r.id} is superseded by ${next.id}, but ${next.id} does not say it supersedes ${r.id}.` });
      }
    }
  }
  return out;
}

/**
 * Files the diff changes that an active record owns. A record added or changed in the same diff is
 * the build it describes (or its supersede), so its files are not warned about.
 */
export function driftWarnings(active: JsonRecord[], changed: string[]): Finding[] {
  const changedSet = new Set(changed);
  const out: Finding[] = [];
  for (const f of active) {
    const own = `${RECORDS_DIR.split("\\").join("/")}/${f.json}`;
    if (changedSet.has(own)) continue;
    for (const file of f.record.code.files) {
      if (!changedSet.has(file)) continue;
      out.push({
        level: "warning",
        record: f.id,
        file,
        message:
          `${file} implements decision ${f.id} (${f.record.topic}). Check the change still matches it: run Compare against the mockup ` +
          `(vc check --url, or compare_screen in vc), or save a new record that supersedes ${f.id}.`,
      });
    }
  }
  return out;
}

export function countRecords(found: FoundRecord[]): CheckReport["records"] {
  const c = { active: 0, superseded: 0, revoked: 0, legacy: 0, invalid: 0 };
  for (const f of found) {
    if (f.kind === "legacy") c.legacy++;
    else if (f.kind === "invalid") c.invalid++;
    else c[f.record.status]++;
  }
  return c;
}

/** The static check. Throws SetupError when it cannot run. */
export async function staticCheck(root: string, opts: CheckOptions = {}): Promise<CheckReport> {
  let found = loadRecords(root);
  if (opts.only?.length) {
    const want = new Set(opts.only);
    const missing = opts.only.filter((id) => !found.some((f) => f.id === id));
    if (missing.length) throw new SetupError(`--only: no record ${missing.join(", ")} in ${RECORDS_DIR}.`);
    // Supersede links are judged against every record; the rest only for the ones asked for.
    const links = checkRecords(root, found).filter((x) => x.record && want.has(x.record));
    found = found.filter((f) => want.has(f.id));
    return finish(root, found, links, opts);
  }
  return finish(root, found, checkRecords(root, found), opts);
}

async function finish(root: string, found: FoundRecord[], findings: Finding[], opts: CheckOptions): Promise<CheckReport> {
  let changed: string[] | null = null;
  if (opts.base) {
    changed = await changedSinceBase(root, opts.base, opts.git ?? gitLines);
    const active = found.filter((f): f is JsonRecord => f.kind === "json" && f.record.status === "active");
    findings = [...findings, ...driftWarnings(active, changed)];
  }
  return { code: exitCode(findings, opts.failOnWarn ?? false), findings, records: countRecords(found), changed, base: opts.base ?? null };
}

export function exitCode(findings: Finding[], failOnWarn: boolean): 0 | 1 {
  return findings.some((f) => f.level === "error" || (failOnWarn && f.level === "warning")) ? 1 : 0;
}

/** `%`, CR and LF escaped for a GitHub Actions workflow command; `,` and `:` too in properties. */
const ghData = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const ghProp = (s: string) => ghData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** `::warning file=…,title=…::message` lines for GitHub Actions. */
export function annotations(findings: Finding[]): string {
  return findings
    .map((f) => {
      const props = [f.file ? `file=${ghProp(f.file)}` : null, `title=${ghProp(f.record ? `Decision ${f.record}` : "Decision records")}`].filter(Boolean).join(",");
      return `::${f.level} ${props}::${ghData(f.message)}\n`;
    })
    .join("");
}

/** Plain text for the terminal. */
export function formatReport(r: CheckReport): string {
  const out: string[] = [];
  if (r.setupError) return `vc check: ${r.setupError}\n`;
  const c = r.records;
  out.push(`Decision records: ${c.active} active, ${c.superseded} superseded, ${c.revoked} revoked${c.legacy ? `, ${c.legacy} legacy (not checked)` : ""}${c.invalid ? `, ${c.invalid} invalid` : ""}.`);
  if (r.base) out.push(`Changed since ${r.base}: ${r.changed?.length ?? 0} file${r.changed?.length === 1 ? "" : "s"}.`);
  for (const f of r.findings) out.push(`${f.level === "error" ? "error" : "warning"}${f.record ? ` [${f.record}]` : ""}: ${f.message}`);
  const errors = r.findings.filter((f) => f.level === "error").length;
  const warnings = r.findings.length - errors;
  out.push(r.code === 0 ? `OK${warnings ? ` with ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}.` : `Drift: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}.`);
  return out.join("\n") + "\n";
}
