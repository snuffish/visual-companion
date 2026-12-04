import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AuthError, STRIPPED_CREDENTIALS, assertAccount, assertSubscription, buildSdkEnv, loadToken } from "../../../src/server/cli/env.js";
import { tempDir } from "../helpers.js";

const TOKEN = "sk-ant-oat01-" + "t".repeat(60);

function tokenFile(mode: number, body: unknown = { env: { CLAUDE_CODE_OAUTH_TOKEN: TOKEN } }): string {
  const f = join(tempDir(), "settings.api-key.json");
  writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body));
  chmodSync(f, mode);
  return f;
}

describe("server/env.ts buildSdkEnv", () => {
  it("drops the 5 credentials that outrank the OAuth token and adds the token", () => {
    const parent = Object.fromEntries([...STRIPPED_CREDENTIALS.map((k) => [k, "x"]), ["PATH", "/bin"]]);
    const env = buildSdkEnv(parent, TOKEN);
    for (const k of STRIPPED_CREDENTIALS) expect(env).not.toHaveProperty(k);
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(env.PATH).toBe("/bin");
  });
});

describe("server/env.ts loadToken", () => {
  it("reads env.CLAUDE_CODE_OAUTH_TOKEN from a 0600 file", () => {
    expect(loadToken(tokenFile(0o600))).toBe(TOKEN);
  });
  it("refuses a file others can read", () => {
    expect(() => loadToken(tokenFile(0o644))).toThrow(/chmod 600/);
  });
  it("refuses a missing file, bad JSON and an empty token", () => {
    expect(() => loadToken(join(tempDir(), "nope.json"))).toThrow(AuthError);
    expect(() => loadToken(tokenFile(0o600, "{not json"))).toThrow(/not valid JSON/);
    expect(() => loadToken(tokenFile(0o600, { env: { CLAUDE_CODE_OAUTH_TOKEN: "" } }))).toThrow(/no env/);
  });
});

describe("server/env.ts billing guards", () => {
  it("assertSubscription: only apiKeySource none passes (spike P1)", () => {
    expect(() => assertSubscription({ apiKeySource: "none" })).not.toThrow();
    for (const s of ["ANTHROPIC_API_KEY", "apiKeyHelper", "oauth", "user", undefined]) {
      expect(() => assertSubscription({ apiKeySource: s })).toThrow(AuthError);
    }
  });
  it("assertAccount: the token must be the credential, first party, no API key (spike P1c)", () => {
    expect(() => assertAccount({ tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiProvider: "firstParty" })).not.toThrow();
    expect(() => assertAccount({ tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiKeySource: "ANTHROPIC_API_KEY" })).toThrow(AuthError);
    expect(() => assertAccount({ tokenSource: "claude.ai" })).toThrow(AuthError);
    expect(() => assertAccount({ tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiProvider: "bedrock" })).toThrow(AuthError);
  });
});
