import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** The folder every repo's artifact root sits in: `${AGENT_ARTIFACTS_DIR:-~/.cache/agent-artifacts}` (as `artifactRoot` in cli/main.ts). */
export function artifactBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.AGENT_ARTIFACTS_DIR || join(homedir(), ".cache", "agent-artifacts");
}

/**
 * Whether `root` is an artifact root vc uses: one of `own` (the roots this caller works in), else
 * `VC_ARTIFACT_DIR` when it is set, else a repo folder right inside `artifactBase`.
 */
export function isArtifactRoot(root: string, own: string[], env: NodeJS.ProcessEnv = process.env): boolean {
  const r = resolve(root);
  if (own.some((o) => resolve(o) === r)) return true;
  if (env.VC_ARTIFACT_DIR) return resolve(env.VC_ARTIFACT_DIR) === r;
  return dirname(r) === resolve(artifactBase(env));
}
