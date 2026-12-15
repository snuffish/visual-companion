import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import { tempDir } from "../server/helpers.js";
import { appPerTest, canRun, frame, git, sent, shotsDir } from "./harness.js";
import { BLOCKS_WHY, blocksScreen, BRIEF, briefScreen, designModel, FIXTURE_ENV, FIXTURE_NEW, newMapScreen, PART_CARDS, PARTS_WHY, partsScreen, SCHEMATIC } from "./circuit-new-screens.js";

// /vc:circuit new in a repo with no KiCad project, without a model and without kicad-cli (CI has
// none): the test plays Claude's part as SKILL.md's create steps say (brief, blocks, parts, then the
// map with what sending it writes), and runs schematic.mjs as the skill does: validate, write with the
// sent sha256, then check against the recorded netlist of that board. It checks that the picks, the
// arrow and the fields come back where the skill reads them, and that the write adds only the new
// folder. Whether Claude follows SKILL.md is a real-session check. VC_SHOTS_DIR=<dir> also saves screenshots.

const sh = (cwd: string, cmd: string) => spawnSync("sh", ["-c", cmd], { cwd, encoding: "utf8" });
const node = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [SCHEMATIC, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...FIXTURE_ENV } });
const openApp = appPerTest();

describe.skipIf(!canRun)("end to end: /vc:circuit new in a repo with no board", () => {
  it("brief, blocks and parts come back; the sent map's sha256 writes exactly the files it named; the netlist matches; only the new folder appears", async () => {
    const cwd = tempDir("vc-e2e-circuit-new-");
    writeFileSync(join(cwd, "README.md"), "# Firmware\n");
    git(cwd, "init", "-q");
    git(cwd, "add", ".");
    git(cwd, "commit", "-q", "-m", "start");
    // No argument and no KiCad project: the skill offers create (the search finds nothing).
    expect(sh(cwd, String.raw`git ls-files | rg '\.kicad_(pro|sch|pcb)$|\.net$'`).stdout).toBe("");

    const app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // C1: the brief, filled from the chat; the user corrects the power line.
    const brief = hub.screens.show("circuit-sensor-node-brief.html", briefScreen());
    await expect.poll(() => f.locator(".wf-form input").count()).toBe(BRIEF.length);
    expect(await f.locator(".option").count()).toBe(0);
    await f.locator('input[name="power"]').fill("5 V from a 2-pin header, up to 150 mA");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "circuit-new-brief.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r1 = await sent(brief);
    expect(r1.fields).toMatchObject({ slug: "sensor-node", power: "5 V from a 2-pin header, up to 150 mA" });

    // C2: the blocks; an arrow from the sensor block to the power block proposes a signal.
    const blocks = hub.screens.show("circuit-sensor-node-blocks.html", blocksScreen(BLOCKS_WHY));
    await expect.poll(() => f.locator(".wf-block[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["b-power", "b-mcu", "b-sensor"]);
    expect(await f.locator(".wf-blocks > :last-child").evaluate((el) => el.tagName.toLowerCase())).toBe("svg");
    await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
    await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
    const from = (await f.locator("#b-sensor").boundingBox())!;
    const to = (await f.locator("#b-power").boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height - 8);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height - 8, { steps: 8 });
    await page.mouse.up();
    await f.locator(".vc-box-note textarea").fill("Sensor enable from Power?");
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r2 = await sent(blocks);
    expect(r2.drawings).toEqual([
      expect.objectContaining({ note: "Sensor enable from Power?", arrows: [expect.objectContaining({ fromElement: expect.stringMatching(/^#b-sensor\b/), toElement: expect.stringMatching(/^#b-power\b/) })] }),
    ]);

    // C3: one card per block; the user takes A twice and notes the third.
    const parts = hub.screens.show("circuit-sensor-node-parts.html", partsScreen(PARTS_WHY));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(PART_CARDS.map((c) => `p${c.k}`));
    await f.locator('[data-choice="p1-a"]').click();
    await f.locator('[data-choice="p2-a"]').click();
    await f.locator('[data-choice="p3-a"]').click();
    await f.locator('textarea[name="p3-note"]').fill("4.7k is fine for 100 kHz");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "circuit-new-parts.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r3 = await sent(parts);
    expect(r3.choices).toEqual(["p1-a", "p2-a", "p3-a"]);
    expect(r3.recommended).toEqual(["p1-a", "p2-a", "p3-a"]);
    expect(r3.fields).toMatchObject({ "p3-note": "4.7k is fine for 100 kHz" });

    // C4: the design JSON from the picks (the fixture's), validated; its header names what sending writes.
    const tmp = tempDir("vc-e2e-circuit-new-tmp-");
    cpSync(join(FIXTURE_NEW, "design.json"), join(tmp, "design.json"));
    const v = node(tmp, "validate", join(tmp, "design.json"));
    expect(v.stderr).toBe("");
    const valid = JSON.parse(v.stdout) as { sha256: string; files: string[]; labelled: string[] };
    const folder = join(cwd, "sensor-node");
    const map = hub.screens.show("circuit-sensor-node-map.html", newMapScreen(designModel(), { folder, files: valid.files, sha256: valid.sha256, labelled: valid.labelled }));
    await expect.poll(() => f.locator(".wf-lane[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["l-power", "l-mcu", "l-sensor"]);
    expect(await f.locator("#write").innerText()).toContain(valid.sha256);
    expect(await f.locator("#n-u1 li[id]").count()).toBeGreaterThan(0);
    expect(await f.locator(".wf-chips [id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(expect.arrayContaining(["net-plus-3v3", "net-gnd", "net-sda", "net-scl"]));
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "circuit-new-map.png") });
    // A plain send: no comment, no arrow, no defer.
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r4 = await sent(map);
    expect(r4.comments ?? []).toEqual([]);
    expect(r4.drawings ?? []).toEqual([]);
    const sentSha = /design sha256 ([0-9a-f]{64})/.exec(await f.locator("#write").innerText())?.[1];
    expect(sentSha).toBe(valid.sha256);

    // C5: write with the sent sha256; the files are exactly the header's; the recorded netlist of this board matches.
    const w = node(cwd, "write", join(tmp, "design.json"), "sensor-node", "--design-sha", sentSha!);
    expect(w.status, w.stderr).toBe(0);
    expect(readdirSync(folder).sort()).toEqual([...valid.files].sort());
    for (const file of valid.files) expect(readFileSync(join(folder, file), "utf8")).toBe(readFileSync(join(FIXTURE_NEW, "expected", file), "utf8"));
    const c = node(cwd, "check", join(folder, "sensor-node.circuit.json"), join(FIXTURE_NEW, "recorded", "board.net"));
    expect(c.stdout.trim()).toBe("netlist matches the design");
    expect(existsSync(join(folder, "sensor-node.kicad_prl"))).toBe(false);
    expect(git(cwd, "status", "--porcelain")).toBe("?? sensor-node/\n");
    // A second write of the same design is refused: the folder exists.
    expect(node(cwd, "write", join(tmp, "design.json"), "sensor-node", "--design-sha", sentSha!).stderr).toMatch(/exists/);

    // C6: the record, read back by skill and slug.
    saveSkillRecord(files, {
      skill: "circuit",
      slug: "sensor-node",
      markdown: `# New board: sensor node\n\n## Asked\n\n- A sensor node on 5 V (\`circuit-sensor-node-brief.html\`)\n\n## Decided\n\n- Blocks power, mcu, sensor; parts p1-a, p2-a, p3-a\n- Written to \`sensor-node/\`, design sha256 \`${sentSha}\`; netlist matches the design\n\n## Open\n\n- Sensor enable from Power (arrow on the blocks screen)\n`,
    });
    expect(readSkillRecord(files, { skill: "circuit", slug: "sensor-node" })).toMatchObject({ found: true, file: "circuit-sensor-node.md" });
    expect(execFileSync("git", ["-C", cwd, "log", "--format=%s"], { encoding: "utf8" })).toBe("start\n");
  });
});
