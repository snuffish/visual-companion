import { join } from "node:path";
import type { CheckArgs } from "./args.js";
import { repoRoot } from "../decisions/decision-record.js";
import { exitCode, SetupError, staticCheck, type CheckReport } from "../decisions/check.js";
import { LiveSetupError, liveCheck, type LiveDeps } from "../decisions/check-live.js";
import { activeRecords, loadRecords } from "../decisions/records.js";

export type CheckEnv = {
  cwd: string;
  /** vc's own folder: live mode reads `dist/runtime` from it. */
  root: string;
  /** Tests pass their own shooter. */
  shoot?: LiveDeps["shoot"];
  env?: NodeJS.ProcessEnv;
};

const EMPTY = { active: 0, superseded: 0, revoked: 0, legacy: 0, invalid: 0 };

/** `vc check`: static mode, then live mode with `--url`. A setup problem is code 2, never a throw. */
export async function runCheck(args: CheckArgs, env: CheckEnv): Promise<CheckReport> {
  try {
    const top = await repoRoot(env.cwd);
    const report = await staticCheck(top, { base: args.base, only: args.only, failOnWarn: args.failOnWarn });
    if (!args.url) return report;
    const want = args.only ? new Set(args.only) : null;
    const active = activeRecords(loadRecords(top)).filter((f) => !want || want.has(f.id));
    const { live, findings } = await liveCheck(top, active, args.url, args.tolerance, { runtimeDir: join(env.root, "dist", "runtime"), shoot: env.shoot, env: env.env });
    const all = [...report.findings, ...findings];
    return { ...report, findings: all, live, code: exitCode(all, args.failOnWarn) };
  } catch (e) {
    if (e instanceof SetupError || e instanceof LiveSetupError) return { code: 2, findings: [], records: EMPTY, changed: null, base: args.base, setupError: e.message };
    throw e;
  }
}
