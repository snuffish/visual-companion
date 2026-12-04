import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkScreenResult } from "../../../src/server/session/caps.js";
import { CONTRACT_MAX_ROWS, ContractStore, renderContract, submitContract, type ContractRow } from "../../../src/server/decisions/contract.js";
import { escapeHtml } from "../../../src/server/util/escape-html.js";
import { Hub, type Client } from "../../../src/server/session/hub.js";
import type { ServerMsg } from "../../../src/shared/protocol.js";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

const row = (i: number, over: Partial<ContractRow> = {}): ContractRow => ({
  id: `r${i}`,
  region: "Header",
  label: `Button ${i}`,
  look: "dark, filled, text",
  content: "Save",
  lines: 1,
  replaces: "the old Save link",
  ...over,
});

function setup() {
  const files = new SessionFiles(tempDir(), "s1");
  const hub = new Hub({ files, context: { cwd: "/repo", forkOf: null, sessionId: null }, screenUrl: (id) => `/cap/c/${id}`, headSha: async () => null });
  const got: ServerMsg[] = [];
  const tab: Client = { send: (m) => got.push(m) };
  hub.connect(tab);
  return { hub, files, tab, got };
}

/** Shows a mockup and sends it, so it is a screen the contract may name. */
async function showMockup(hub: Hub, tab: Client, file = "layout.html") {
  const shown = hub.screens.show(file, "<p>mockup</p>");
  hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { choices: [] } });
  await shown;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("server/contract.ts submit_contract", () => {
  it("round trip: rows become a screen, the answer merges by index, the contract is saved 0600", async () => {
    const { hub, files, tab, got } = setup();
    await showMockup(hub, tab);
    const p = submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [row(0), row(1)] });
    await tick();
    const screen = hub.screens.current()!;
    expect(screen.file).toBe("contract-layout-1.html");
    expect(hub.screens.html(screen.id)).toContain('name="r1-note"');
    // A field the server did not make (approve) is ignored.
    hub.handle(tab, { type: "screen-submit", id: screen.id, result: { fields: { r0: "true", "r0-note": "", r1: "false", "r1-note": "bigger", approve: "true" }, message: "close" } });
    const r = await p;
    expect(r).toMatchObject({ status: "sent", file: "contract-layout-1.html", message: "close", contract: { screen: "layout.html", state: "proposed" } });
    expect(r.status === "sent" && r.contract.rows).toEqual([
      { id: "r0", label: "Button 0", agreed: true, note: "" },
      { id: "r1", label: "Button 1", agreed: false, note: "bigger" },
    ]);
    const path = files.dir + "/contract-layout.json";
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ screen: "layout.html", version: 1, state: "proposed", reminded: false });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(got.filter((m) => m.type === "contract").at(-1)).toEqual({ type: "contract", contract: { screen: "layout.html", state: "proposed", rows: 2, open: 1 } });

    // Fixed and sent again: every row agreed.
    const again = submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [row(0), row(1, { label: "Bigger button" })] });
    await tick();
    expect(hub.screens.current()!.file).toBe("contract-layout-2.html");
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { fields: { r0: "true", r1: "true" } } });
    expect(await again).toMatchObject({ status: "sent", contract: { state: "agreed" } });
    expect(hub.contracts.get("layout.html")).toMatchObject({ version: 2, state: "agreed" });
  });

  it(`${CONTRACT_MAX_ROWS} rows fit the screen caps; ${CONTRACT_MAX_ROWS + 1} are refused`, async () => {
    const { hub, files, tab } = setup();
    await showMockup(hub, tab);
    const rows = Array.from({ length: CONTRACT_MAX_ROWS }, (_, i) => row(i));
    const fields = Object.fromEntries(rows.flatMap((_, i) => [[`r${i}`, "true"], [`r${i}-note`, ""]]));
    expect(checkScreenResult({ fields }).ok).toBe(true);
    const p = submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows });
    await tick();
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { fields } });
    expect(await p).toMatchObject({ status: "sent", contract: { state: "agreed" } });
    await expect(submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [...rows, row(99)] })).rejects.toThrow(/rows/);
  });

  it("escapes model text in text and attribute contexts", () => {
    const html = renderContract("layout.html", [row(0, { label: `<img src=x onerror="alert(1)">'&`, region: '"><script>x</script>' })]);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;");
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("refuses a screen that was not shown, a generated screen, a state key and duplicate ids", async () => {
    const { hub, files, tab } = setup();
    await showMockup(hub, tab);
    const submit = (input: unknown) => submitContract(hub.screens, hub.contracts, files, input);
    await expect(submit({ screen: "never.html", rows: [row(0)] })).rejects.toThrow(/has not been shown/);
    await expect(submit({ screen: "contract-layout-1.html", rows: [row(0)] })).rejects.toThrow(/file name of a mockup/);
    await expect(submit({ screen: "layout.html", rows: [{ ...row(0), state: "approved" }] })).rejects.toThrow(/malformed/);
    await expect(submit({ screen: "layout.html", rows: [row(0)], approved: true })).rejects.toThrow(/malformed/);
    await expect(submit({ screen: "layout.html", rows: [row(0), row(0)] })).rejects.toThrow(/unique/);
    expect(hub.screens.current()).toBeNull();
  });

  it("a cancelled or superseded contract screen leaves the contract as it was", async () => {
    const { hub, files, tab } = setup();
    await showMockup(hub, tab);
    const first = submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [row(0)] });
    await tick();
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { fields: { r0: "true" } } });
    await first;
    const again = submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [row(0, { label: "changed" })] });
    await tick();
    hub.screens.cancel("interrupt");
    expect(await again).toEqual({ status: "cancelled", file: "contract-layout-2.html", contract: { screen: "layout.html", state: "agreed" } });
    expect(hub.contracts.get("layout.html")).toMatchObject({ version: 1, state: "agreed", rows: [{ label: "Button 0" }] });
  });
});

describe("server/contract.ts ContractStore", () => {
  function agreed() {
    const files = new SessionFiles(tempDir(), "s1");
    const store = new ContractStore(files);
    store.save({ screen: "layout.html", version: 1, state: "agreed", reminded: false, file: "contract-layout-1.html", rows: [{ ...row(0), agreed: true, note: "" }], updatedAt: 0 });
    return store;
  }

  it("reminds once per contract, lets a repeated stop through, and skips when no tab is open", () => {
    const store = agreed();
    expect(store.stopCheck({ stop_hook_active: false }, false)).toEqual({});
    expect(store.stopCheck({ stop_hook_active: true }, true)).toEqual({});
    expect(store.stopCheck({ stop_hook_active: false }, true)).toMatchObject({ decision: "block", reason: expect.stringContaining("layout.html") });
    expect(store.stopCheck({ stop_hook_active: false }, true)).toEqual({});
  });

  it("an edit moves an agreed contract to built; states never move back", () => {
    const store = agreed();
    store.markBuilt();
    expect(store.status()).toMatchObject({ state: "built" });
    expect(store.advance("layout.html", "agreed")).toBe(false);
    expect(store.advance("layout.html", "compared")).toBe(true);
    store.markBuilt();
    expect(store.status()).toMatchObject({ state: "compared" });
    expect(store.stopCheck({}, true)).toEqual({});
  });

  it("keeps the files edits wrote until approval, once each", () => {
    const store = agreed();
    store.markBuilt("/repo/a.ts");
    store.markBuilt("/repo/a.ts");
    store.advance("layout.html", "compared");
    store.markBuilt("/repo/b.ts");
    expect(store.get("layout.html")).toMatchObject({ state: "compared", edited: ["/repo/a.ts", "/repo/b.ts"] });
    store.advance("layout.html", "approved");
    store.markBuilt("/repo/c.ts");
    expect(store.get("layout.html")!.edited).toEqual(["/repo/a.ts", "/repo/b.ts"]);
  });

  it("an agreed contract keeps the commit it was agreed at, and the topic Claude named", async () => {
    const { hub, files, tab } = setup();
    await showMockup(hub, tab);
    const p = submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [row(0)], topic: "settings-page" }, { head: async () => "abc123" });
    await tick();
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { fields: { r0: "true" } } });
    await p;
    expect(hub.contracts.get("layout.html")).toMatchObject({ state: "agreed", agreedHead: "abc123", topic: "settings-page" });
    await expect(submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [row(0)], topic: "Bad Topic" })).rejects.toThrow(/topic/);
  });

  it("a proposed contract is not reminded about and not built", () => {
    const files = new SessionFiles(tempDir(), "s1");
    const store = new ContractStore(files);
    store.save({ screen: "a.html", version: 1, state: "proposed", reminded: false, file: "contract-a-1.html", rows: [{ ...row(0), agreed: false, note: "x" }], updatedAt: 0 });
    store.markBuilt();
    expect(store.status()).toMatchObject({ state: "proposed", open: 1 });
    expect(store.stopCheck({}, true)).toEqual({});
  });

  it("hello carries the contract; a session switch clears it", async () => {
    const { hub, files, tab } = setup();
    await showMockup(hub, tab);
    const p = submitContract(hub.screens, hub.contracts, files, { screen: "layout.html", rows: [row(0)] });
    await tick();
    hub.handle(tab, { type: "screen-submit", id: hub.screens.current()!.id, result: { fields: { r0: "true" } } });
    await p;
    const got: ServerMsg[] = [];
    hub.connect({ send: (m) => got.push(m) });
    expect(got[0]).toMatchObject({ type: "hello", contract: { screen: "layout.html", state: "agreed" } });
    hub.reset({ cwd: "/repo", forkOf: null, sessionId: null });
    expect(got.at(-1)).toMatchObject({ type: "hello", contract: null });
  });
});
