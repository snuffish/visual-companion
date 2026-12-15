import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { why } from "../../src/server/decisions/why.js";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import { appPerTest, canRun, fixtureRepo, frame, git, ROOT, sent, shotsDir } from "./harness.js";
import { FINDINGS, FINDINGS_WHY, findingsScreen, FIXTURE, MAP_WHY, mapScreen, type Model, netId } from "./circuit-screens.js";

// /vc:circuit on the fixture repo, without a model and without kicad-cli (CI has none): the test plays
// Claude's part as the skill's steps say (find the KiCad files, run netlist.mjs on the recorded
// board.net, then the map and findings screens in the markup SKILL.md asks for), and checks that the
// user's comment, arrow and verdicts come back where the skill reads them, and that nothing in the
// project changes. Whether Claude follows SKILL.md is a real-session check. VC_SHOTS_DIR=<dir> also
// saves screenshots.

const HELPER = join(ROOT, "src", "plugin", "skills", "circuit", "netlist.mjs");
const sh = (cwd: string, cmd: string) => execFileSync("sh", ["-c", cmd], { cwd, encoding: "utf8" });
const repo = () => fixtureRepo("vc-e2e-circuit-", FIXTURE, "sensor-board");
const openApp = appPerTest();

describe.skipIf(!canRun)("end to end: /vc:circuit on a fixture repo", () => {
  it("parts and nets from the recorded netlist; the map's comment and arrow and the finding verdicts come back; the record reads back; nothing changes", async () => {
    const cwd = repo();

    // Step 1: the skill's own search for the design files, then the helper on the recorded netlist.
    const found = sh(cwd, String.raw`git ls-files | rg '\.kicad_(pro|sch|pcb)$|\.net$'`).trim().split("\n");
    expect(found).toEqual(["board.kicad_pro", "board.kicad_sch", "board.net", "mcu.kicad_sch", "power.kicad_sch"]);
    const model = JSON.parse(execFileSync("node", [HELPER, join(cwd, "board.net")], { encoding: "utf8" })) as Model;
    expect(model.sheets).toEqual(["/", "/power/", "/mcu/"]);
    expect(model.parts.map((p) => p.ref)).toEqual(["C1", "C2", "C3", "D1", "J1", "R1", "R2", "U1", "U2", "U3"]);
    // Step 0: no decision record owns the design files in this repo.
    expect((await why(cwd, "board.kicad_sch", null)).records).toEqual([]);

    const app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // Step 2: the map. Ten parts, so signal nets are lines; every pin row and every net has its own id.
    const map = hub.screens.show("circuit-board-map.html", mapScreen("The sensor board", model, MAP_WHY));
    await expect.poll(() => f.locator(".wf-lane[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["l-power", "l-mcu"]);
    expect(await f.locator(".wf-part[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["c1", "c2", "j1", "u1", "c3", "d1", "r1", "r2", "u2", "u3"].map((r) => `n-${r}`));
    expect(await f.locator("#n-u1 li[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["n-u1--1", "n-u1--2", "n-u1--3", "n-u1--4", "n-u1--5"]);
    // Net chips: power and ground first, with node counts; the unconnected nets last.
    const chips = await f.locator(".wf-chips [id]").evaluateAll((els) => els.map((e) => e.id));
    expect(chips.slice(0, 3)).toEqual(["net-plus-3v3", "net-plus-5v", "net-gnd"]);
    expect(chips).toHaveLength(model.nets.length);
    expect(chips).toEqual(expect.arrayContaining(["net-mcu-sda", "net-mcu-scl", "net-mcu-nrst", "net-mcu-led-a", "net-mcu-led-r", "net-unconnected-u1-en-pad3"]));
    expect(chips.at(-1)).toBe(netId("unconnected-(U1-NC-Pad4)"));
    expect(await f.locator("#net-gnd small").innerText()).toBe("8");
    // Pin rows: number, name, type in words, net; unconnected and no_connect say so.
    expect(await f.locator("#n-u1--1").innerText()).toContain("power input · +5V");
    expect(await f.locator("#n-u1--3").innerText()).toContain("not connected");
    expect(await f.locator("#n-u1--4").innerText()).toContain("NC (by design)");
    expect(await f.locator("#n-u2--3").innerText()).toContain("/mcu/SDA");
    // Signal nets as lines (SDA, SCL, NRST, LED_A, LED_R, each with two nodes), in one layer after the lanes.
    expect(await f.locator(".wf-rels > path").count()).toBe(5);
    expect(await f.locator(".wf-er > :last-child").evaluate((el) => el.tagName.toLowerCase())).toBe("svg");

    // The user asks about a pin by comment...
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#n-u1--3").click();
    await f.locator(".vc-comment textarea").fill("Is EN meant to float?");
    await page.getByRole("button", { name: /Comment/ }).click();
    // ...and draws an arrow from U2's SDA pin to the SDA chip, to propose pull-ups on it.
    await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
    await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
    // The always-open strip and the drawing row push U2 below a 900px fold: give the drag a taller page.
    await page.setViewportSize({ width: 1440, height: 1200 });
    const from = (await f.locator("#n-u2--3").boundingBox())!;
    const to = (await f.locator("#net-mcu-sda").boundingBox())!;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await f.locator(".vc-box-note textarea").fill("Needs pull-ups");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "circuit-map.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r1 = await sent(map);
    expect(r1.comments).toEqual([expect.objectContaining({ selector: expect.stringMatching(/^#n-u1--3\b/), note: "Is EN meant to float?" })]);
    expect(r1.drawings).toEqual([
      expect.objectContaining({ note: "Needs pull-ups", arrows: [expect.objectContaining({ fromElement: expect.stringMatching(/^#n-u2--3\b/), toElement: expect.stringMatching(/^#net-mcu-sda\b/) })] }),
    ]);

    // Step 3: the findings, each card naming the pins and nets it rests on by their map ids.
    const findings = hub.screens.show("circuit-board-findings.html", findingsScreen(FINDINGS_WHY, FINDINGS));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["f1", "f2", "f3"]);
    expect(await f.locator("#f1 .wf-risk th").allInnerTexts()).toEqual(["Spin", "Bodge", "BOM", "Confidence"]);
    expect(await f.locator("#f1 .wf-tag").innerText()).toBe("ERC");
    expect(await f.locator("#f1").innerText()).toContain("n-u1--3");
    // Every id a card names exists on the map the user just saw.
    for (const id of FINDINGS.flatMap((x) => x.rests.map((r) => r.id))) expect(model.parts.some((p) => id.startsWith(`n-${p.ref.toLowerCase()}`)) || chips.includes(id), id).toBe(true);
    await f.locator('[data-choice="f1-do"]').click();
    await f.locator('[data-choice="f2-change"]').click();
    await f.locator('textarea[name="f2-note"]').fill("C3 is next to U2 on the layout; check it first");
    await f.locator('[data-choice="f3-drop"]').click();
    // The three verdicts sit side by side.
    expect((await f.locator("#f1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "circuit-findings.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r2 = await sent(findings);
    expect(r2.choices).toEqual(["f1-do", "f2-change", "f3-drop"]);
    expect(r2.recommended).toEqual(["f1-do", "f2-do", "f3-do"]);
    expect(r2.fields).toMatchObject({ "f2-note": "C3 is next to U2 on the layout; check it first" });

    // Step 5, and a later run's step 0: the record, read back by skill and slug.
    saveSkillRecord(files, {
      skill: "circuit",
      slug: "board",
      markdown: `# Circuit review of the sensor board\n\n## Asked\n\n- The whole board (\`circuit-board-map.html\`), from \`board.net\` (no kicad-cli)\n\n## Decided\n\n- **f1** Do: tie U1.3 (EN) to +5V (ERC \`pin_not_connected\`, \`circuit-board-findings.html\`)\n- **f2** Change: decoupling for U2.1 (VDD); C3 is next to U2 on the layout, check it first (Netlist)\n\n## Open\n\n- **f3** Drop: SDA and SCL pull-ups, set in firmware\n`,
    });
    const record = readSkillRecord(files, { skill: "circuit", slug: "board" });
    expect(record).toMatchObject({ found: true, file: "circuit-board.md" });
    expect(readFileSync(join(files.dir, "circuit-board.md"), "utf8")).toContain("tie U1.3 (EN) to +5V");
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **circuit** `board`: `circuit-board.md`");
    // Nothing above changed the project: no schematic edit, no file kicad-cli would have written.
    expect(git(cwd, "status", "--porcelain")).toBe("");
  });
});
