import { execFileSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { why } from "../../src/server/decisions/why.js";
import { readSkillRecord, saveSkillRecord } from "../../src/server/decisions/skill-records.js";
import type { ScreenOutcome } from "../../src/server/screens/show-screen.js";
import { tempDir } from "../server/helpers.js";
import { canRun, closeBrowser, frame, openApp, ROOT, type App } from "./harness.js";
import { CHANGES, CHANGES_WHY, changesScreen, type Column, LANES, MAP_WHY, mapScreen, slug, type Table, TABLES } from "./schema-screens.js";

// /vc:schema on the fixture repo, without a model: the test plays Claude's part as the skill's steps
// say (find the schema files, parse the Prisma models and the SQL migrations into tables, columns,
// keys and relations, search the code that reads the changed columns, then the map and changes
// screens in its markup), and checks that the user's comment, arrow and verdicts come back where the
// skill reads them, and that nothing in the project changes. Whether Claude follows SKILL.md is a
// real-session check (docs/plans/real-session-checks-schema.md). VC_SHOTS_DIR=<dir> also saves screenshots.

const FIXTURE = join(ROOT, "tests", "fixtures", "schema-repo");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });
const sh = (cwd: string, cmd: string) => execFileSync("sh", ["-c", cmd], { cwd, encoding: "utf8" });

/** The fixture in a fresh repository with one commit. */
function repo(): string {
  const dir = tempDir("vc-e2e-schema-");
  cpSync(FIXTURE, dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "tiny-shop-db");
  return dir;
}

/** Prisma `model` blocks: scalar fields become columns; a relation field's `fields`/`references` mark the foreign key. */
function parsePrisma(text: string, source: string): Table[] {
  const lines = text.split("\n");
  const models = new Set([...text.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]!));
  const tables: Table[] = [];
  let cur: Table | null = null;
  const fks: { table: Table; column: string; to: string; ref: string }[] = [];
  lines.forEach((line, i) => {
    const open = /^model (\w+) \{/.exec(line);
    if (open) return void (cur = { name: open[1]!, schema: "public", source: `${source}:${i + 1}`, columns: [] });
    if (!cur) return;
    if (/^\}/.test(line)) return void (tables.push(cur), (cur = null));
    const schema = /@@schema\("(\w+)"\)/.exec(line);
    if (schema) return void (cur.schema = schema[1]!);
    const field = /^\s+(\w+)\s+(\w+)(\[\]|\?)?(.*)$/.exec(line);
    if (!field) return;
    const [, name, type, mod, attrs] = field as unknown as [string, string, string, string | undefined, string];
    if (models.has(type)) {
      const rel = /@relation\(fields: \[(\w+)\], references: \[(\w+)\]\)/.exec(attrs);
      if (rel) fks.push({ table: cur, column: rel[1]!, to: type, ref: rel[2]! });
      return;
    }
    const col: Column = { name: name!, type: type! };
    if (/@id\b/.test(attrs)) col.pk = true;
    if (/@unique\b/.test(attrs)) col.unique = true;
    if (mod === "?") col.nullable = true;
    cur.columns.push(col);
  });
  for (const fk of fks) fk.table.columns.find((c) => c.name === fk.column)!.fk = { table: fk.to, column: fk.ref };
  return tables;
}

/** SQL migrations in file-name order: `CREATE TABLE`, then `ALTER TABLE … ADD COLUMN` on top. */
function parseSql(files: { path: string; text: string }[]): Table[] {
  const tables = new Map<string, Table & { files: string[] }>();
  /** Splits on commas outside parentheses. */
  const parts = (body: string) => {
    const out: string[] = [];
    let depth = 0;
    let cur = "";
    for (const ch of body) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) (out.push(cur.trim()), (cur = ""));
      else cur += ch;
    }
    return [...out, cur.trim()].filter(Boolean);
  };
  const column = (def: string): Column => {
    const [name, type] = def.split(/\s+/) as [string, string];
    const col: Column = { name, type };
    if (/PRIMARY KEY/i.test(def)) col.pk = true;
    if (/\bUNIQUE\b/i.test(def)) col.unique = true;
    if (!/NOT NULL|PRIMARY KEY/i.test(def)) col.nullable = true;
    const ref = /REFERENCES\s+(?:\w+\.)?(\w+)\s*\((\w+)\)/i.exec(def);
    if (ref) col.fk = { table: ref[1]!, column: ref[2]! };
    return col;
  };
  for (const { path, text } of files) {
    const sql = text.replace(/--.*$/gm, "");
    for (const m of sql.matchAll(/CREATE TABLE (\w+)\.(\w+) \(([\s\S]*?)\n\);/g)) {
      const t = { name: m[2]!, schema: m[1]!, source: "", files: [path], columns: [] as Column[] };
      for (const def of parts(m[3]!)) {
        const pk = /^PRIMARY KEY \(([^)]+)\)/i.exec(def);
        if (pk) for (const n of pk[1]!.split(",").map((s) => s.trim())) t.columns.find((c) => c.name === n)!.pk = true;
        else t.columns.push(column(def));
      }
      tables.set(`${m[1]}.${m[2]}`, t);
    }
    for (const m of sql.matchAll(/ALTER TABLE (\w+\.\w+) ADD COLUMN ([^;]+);/g)) {
      const t = tables.get(m[1]!)!;
      t.columns.push(column(m[2]!.trim()));
      if (!t.files.includes(path)) t.files.push(path);
    }
  }
  return [...tables.values()].map(({ files: f, ...t }) => ({ ...t, source: f.map((p, i) => (i ? basename(p) : p)).join(", ") }));
}

let app: App | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});
afterAll(closeBrowser);

const shotsDir = process.env.VC_SHOTS_DIR;
const sent = async (p: Promise<ScreenOutcome>) => {
  const o = await p;
  if (o.status !== "sent") throw new Error(`screen ${o.status}`);
  return o.result;
};

describe.skipIf(!canRun)("end to end: /vc:schema on a fixture repo", () => {
  it("tables from Prisma and SQL migrations; the map's comment and arrow and the change verdicts come back; the record reads back; nothing changes", async () => {
    const cwd = repo();

    // Step 1: the skill's own search for schema files, then the parse.
    const found = sh(cwd, String.raw`git ls-files | rg '\.prisma$|migrations/.+\.sql$|db/(schema\.rb|structure\.sql)$|models\.py$|models/[^/]+\.py$|schema\.ts$|\.entity\.ts$|drizzle\.config\.|ModelSnapshot\.cs$'`).trim().split("\n");
    expect(found).toEqual(["migrations/001_reporting.sql", "migrations/002_refunds.sql", "prisma/schema.prisma"]);
    const tables = [
      ...parsePrisma(readFileSync(join(cwd, "prisma/schema.prisma"), "utf8"), "prisma/schema.prisma"),
      ...parseSql(found.filter((f) => f.endsWith(".sql")).map((path) => ({ path, text: readFileSync(join(cwd, path), "utf8") }))),
    ];
    expect(tables).toEqual(TABLES);
    // Step 0: no decision record owns the schema files in this repo.
    expect((await why(cwd, "prisma/schema.prisma", null)).records).toEqual([]);

    app = await openApp({ context: { cwd, forkOf: null, sessionId: null } });
    const { hub, page, files } = app;
    const f = frame(page);

    // Step 2: the ER map. Seven tables, so relations are lines; every column row has its own id.
    const map = hub.screens.show("schema-all-map.html", mapScreen("The data model of tiny-shop-db", LANES, tables, MAP_WHY));
    await expect.poll(() => f.locator(".wf-lane[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["l-accounts", "l-shop", "l-reporting"]);
    expect(await f.locator(".wf-table[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(TABLES.map((t) => `n-${slug(t.name)}`));
    expect(await f.locator("#n-order li[id]").evaluateAll((els) => els.map((e) => e.id))).toContain("n-order--shipping-street");
    expect(await f.locator(".wf-rels > path").count()).toBe(TABLES.flatMap((t) => t.columns.filter((c) => c.fk)).length);
    expect(await f.locator("#n-order-item--product-id").innerText()).toContain("FK → Product");

    // The user asks about a column by comment...
    await page.getByRole("button", { name: /Comment/ }).click();
    await f.locator("#n-daily-sales--revenue-cents").click();
    await f.locator(".vc-comment textarea").fill("Can this overflow?");
    await page.getByRole("button", { name: /Comment/ }).click();
    // ...and draws an arrow from a column of Order to the accounts lane, below its tables.
    await page.getByRole("button", { name: "▭ Draw", exact: true }).click();
    await page.getByRole("radio", { name: "↗ Arrow", exact: true }).click();
    const from = (await f.locator("#n-order--shipping-street").boundingBox())!;
    const session = (await f.locator("#n-session").boundingBox())!;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(session.x + session.width / 2, session.y + session.height + 70, { steps: 8 });
    await page.mouse.up();
    await f.locator(".vc-box-note textarea").fill("The address belongs with the user");
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "schema-map.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r1 = await sent(map);
    expect(r1.comments).toEqual([expect.objectContaining({ selector: expect.stringMatching(/^#n-daily-sales--revenue-cents\b/), note: "Can this overflow?" })]);
    expect(r1.drawings).toEqual([
      expect.objectContaining({ note: "The address belongs with the user", arrows: [expect.objectContaining({ fromElement: expect.stringMatching(/^#n-order--shipping-street\b/), toElement: "#l-accounts" })] }),
    ]);

    // Step 3: the code that reads each changed column, by both its names.
    const readers = (...cols: string[]) =>
      sh(cwd, `rg -n -w ${cols.map((c) => `-e ${c}`).join(" ")} src | cut -d: -f1,2 | LC_ALL=C sort -t: -k1,1 -k2,2n -u`).trim().split("\n");
    expect(readers("shippingStreet", "shippingCity", "shippingZip")).toEqual(CHANGES[0]!.readers);
    expect(readers("userId", "orderId")).toEqual(CHANGES[1]!.readers);
    expect(readers("revenue_cents")).toEqual(CHANGES[2]!.readers);
    const changes = hub.screens.show("schema-all-changes.html", changesScreen(CHANGES_WHY, CHANGES));
    await expect.poll(() => f.locator(".wf-card[id]").evaluateAll((els) => els.map((e) => e.id))).toEqual(["c1", "c2", "c3"]);
    expect(await f.locator("#c1 pre").innerText()).toContain('DROP COLUMN "shippingStreet"');
    expect(await f.locator("#c1 .wf-risk th").allInnerTexts()).toEqual(["Lock", "Backfill", "Data loss", "Rollback"]);
    await f.locator('[data-choice="c1-do"]').click();
    await f.locator('[data-choice="c2-do"]').click();
    await f.locator('[data-choice="c3-drop"]').click();
    await f.locator('textarea[name="c3-note"]').fill("Revenue per day stays far below that");
    // The three verdicts sit side by side.
    expect((await f.locator("#c1 .options").boundingBox())!.height).toBeLessThan(120);
    if (shotsDir) await page.screenshot({ path: join(shotsDir, "schema-changes.png") });
    await page.getByRole("button", { name: "Send to Claude" }).click();
    const r2 = await sent(changes);
    expect(r2.choices).toEqual(["c1-do", "c2-do", "c3-drop"]);
    expect(r2.recommended).toEqual(["c1-do", "c2-do", "c3-do"]);
    expect(r2.fields).toMatchObject({ "c3-note": "Revenue per day stays far below that" });

    // Step 5, and a later run's step 0: the record, with the draft SQL, read back by skill and slug.
    saveSkillRecord(files, {
      skill: "schema",
      slug: "all",
      markdown: `# Schema changes for tiny-shop-db\n\n## Asked\n\n- The whole data model (\`schema-all-map.html\`)\n\n## Decided\n\n- **c2** Do: index Order.userId and OrderItem.orderId (\`schema-all-changes.html\`)\n\n\`\`\`sql\n${CHANGES[1]!.sql}\n\`\`\`\n\n- **c1** Do: move the shipping address into accounts.Address\n\n\`\`\`sql\n${CHANGES[0]!.sql}\n\`\`\`\n\n## Open\n\n- **c3** Drop: revenue per day stays far below the integer limit\n`,
    });
    const record = readSkillRecord(files, { skill: "schema", slug: "all" });
    expect(record).toMatchObject({ found: true, file: "schema-all.md" });
    expect(readFileSync(join(files.dir, "schema-all.md"), "utf8")).toContain('CREATE INDEX CONCURRENTLY "Order_userId_idx"');
    expect(readFileSync(join(files.dir, "decisions.md"), "utf8")).toContain("- **schema** `all`: `schema-all.md`");
    // Nothing above changed the project: no migration file, no schema edit.
    expect(git(cwd, "status", "--porcelain")).toBe("");
  });
});
