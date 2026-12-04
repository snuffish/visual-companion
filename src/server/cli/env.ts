import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Credentials that outrank CLAUDE_CODE_OAUTH_TOKEN in Claude Code's auth precedence. */
export const STRIPPED_CREDENTIALS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
] as const;

export const DEFAULT_TOKEN_FILE = join(homedir(), ".claude", "settings.api-key.json");

export class AuthError extends Error {}

/**
 * Reads the subscription token from a settings file's `env.CLAUDE_CODE_OAUTH_TOKEN`.
 * Claude Code never passes the token to Bash, so the app cannot take it from its own env.
 */
export function loadToken(file = DEFAULT_TOKEN_FILE): string {
  let mode: number;
  try {
    mode = statSync(file).mode & 0o777;
  } catch {
    throw new AuthError(`Token file ${file} not found. Run \`claude setup-token\` and put the token in its env.CLAUDE_CODE_OAUTH_TOKEN.`);
  }
  if (mode & 0o077) throw new AuthError(`Token file ${file} must be private: run chmod 600 ${file}`);
  let token: unknown;
  try {
    token = JSON.parse(readFileSync(file, "utf8"))?.env?.CLAUDE_CODE_OAUTH_TOKEN;
  } catch {
    throw new AuthError(`Token file ${file} is not valid JSON.`);
  }
  if (typeof token !== "string" || token.trim().length < 20) {
    throw new AuthError(`Token file ${file} has no env.CLAUDE_CODE_OAUTH_TOKEN.`);
  }
  return token.trim();
}

/** Env for the SDK child: the parent env minus higher-ranked credentials, plus the token. */
export function buildSdkEnv(parent: NodeJS.ProcessEnv, token: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...parent };
  for (const key of STRIPPED_CREDENTIALS) delete env[key];
  env.CLAUDE_CODE_OAUTH_TOKEN = token;
  return env;
}

/**
 * Pre-flight billing guard, before any prompt is sent: `accountInfo()` answers without a
 * model call and names the token as the credential (spike P1c).
 */
export function assertAccount(info: { tokenSource?: unknown; apiKeySource?: unknown; apiProvider?: unknown }): void {
  const keyOk = info.apiKeySource === undefined || info.apiKeySource === "none";
  if (info.tokenSource !== "CLAUDE_CODE_OAUTH_TOKEN" || !keyOk || (info.apiProvider !== undefined && info.apiProvider !== "firstParty")) {
    throw new AuthError(
      `Refusing to run: Claude Code would not use your subscription token (token source ${String(info.tokenSource)}, API key source ${String(info.apiKeySource)}).`,
    );
  }
}

/**
 * Billing guard at init. The SDK reports `apiKeySource: "none"` for a working OAuth token (spike P1);
 * any other value means an API key is paying.
 */
export function assertSubscription(init: { apiKeySource?: unknown }): void {
  if (init.apiKeySource !== "none") {
    throw new AuthError(`Refusing to run: Claude Code is using an API key (${String(init.apiKeySource)}), not your subscription.`);
  }
}
