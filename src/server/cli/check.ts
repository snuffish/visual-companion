import type { CheckArgs } from "./args.js";
import { repoRoot } from "../decisions/decision-record.js";
import { SetupError, staticCheck, type CheckReport } from "../decisions/check.js";

export type CheckEnv = {
  cwd: string;
  /** vc's own folder: live mode reads `dist/runtime` from it. */
  root: string;
};

const EMPTY = { active: 0, superseded: 0, revoked: 0, legacy: 0, invalid: 0 };

/** `vc check`: static mode, then live mode with `--url`. A setup problem is code 2, never a throw. */
export async function runCheck(args: CheckArgs, env: CheckEnv): Promise<CheckReport> {
  try {
    const top = await repoRoot(env.cwd);
    return await staticCheck(top, { base: args.base, only: args.only, failOnWarn: args.failOnWarn });
  } catch (e) {
    if (e instanceof SetupError) return { code: 2, findings: [], records: EMPTY, changed: null, base: args.base, setupError: e.message };
    throw e;
  }
}
