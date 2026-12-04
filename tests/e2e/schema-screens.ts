/**
 * /vc:schema's screens on the fixture repo (`tests/fixtures/schema-repo`), in the markup its SKILL.md
 * asks for: an ER map (lanes `l-<schema>`, a box `n-<table>` per table with a row `n-<table>--<column>`
 * per column, relations as lines in one SVG layer after the lanes, `_shared/graph.md`), then change
 * cards `c<k>` with Do / Change / Drop, the draft SQL, the code that reads the columns and the risk
 * (`_shared/cards.md`). The e2e and the docs screenshots use them.
 */

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
/** `OrderItem` → `order-item`, `revenue_cents` → `revenue-cents`. */
export const slug = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

export type Column = { name: string; type: string; pk?: boolean; unique?: boolean; nullable?: boolean; fk?: { table: string; column: string } };
export type Table = { name: string; schema: string; source: string; columns: Column[] };

const LANE_W = 270;
const BOX = { x: 12, top: 40, w: 246, head: 40, row: 19, pad: 6, gap: 22 };
const boxHeight = (t: Table) => BOX.head + t.columns.length * BOX.row + BOX.pad;

export const SCHEMA_STYLE = `<style>
  .wf-er{position:relative;background:#fff;color:#1d1d1f;font-size:12px;border:1px solid #dde3ea;border-radius:8px;overflow:hidden}
  .wf-lane{position:absolute;top:0;bottom:0;width:${LANE_W}px;box-sizing:border-box;border-right:1px solid #dde3ea;background:#f7f9fb}
  .wf-lane:last-of-type{border-right:0}
  .wf-lane h3{margin:0;padding:10px 14px;font-size:13px;color:#4a5568;font-family:ui-monospace,monospace}
  .wf-table{position:absolute;left:${BOX.x}px;width:${BOX.w}px;box-sizing:border-box;background:#fff;border:1px solid #9fb1c7;border-radius:6px;overflow:hidden}
  .wf-table header{height:${BOX.head}px;box-sizing:border-box;padding:4px 8px;background:#edf2f7;border-bottom:1px solid #cbd5e0}
  .wf-table header b{font-size:13px}
  .wf-table header small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#666;font-family:ui-monospace,monospace;font-size:10.5px}
  .wf-table ul{list-style:none;margin:0;padding:0 0 ${BOX.pad}px}
  .wf-col{display:flex;justify-content:space-between;gap:6px;height:${BOX.row}px;line-height:${BOX.row}px;padding:0 8px;font-family:ui-monospace,monospace;font-size:11.5px}
  .wf-col i{font-style:normal;color:#666}
  .wf-key{font-family:system-ui,sans-serif;font-size:10px;font-weight:700;border-radius:3px;padding:0 4px;margin-left:3px}
  .wf-pk{background:#fde68a;color:#713f12}
  .wf-uq{background:#ddd6fe;color:#4c1d95}
  .wf-fk{background:#bfdbfe;color:#1e3a8a}
  .wf-rels{position:absolute;inset:0;pointer-events:none}
  .wf-rels path{fill:none;stroke:#4a6fa5;stroke-width:1.4}
  .wf-legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;margin:8px 0 12px;color:var(--text-secondary)}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:0 0 14px}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p,.wf-card li{font-size:13px;margin:4px 0}
  .wf-card ul{margin:4px 0;padding-left:20px}
  .wf-card pre{font-family:ui-monospace,monospace;font-size:12px;white-space:pre;overflow-x:auto;margin:6px 0;background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:6px 10px}
  .wf-risk{border-collapse:collapse;font-size:13px;margin:6px 0 10px;width:100%}
  .wf-risk th{text-align:left;vertical-align:top;padding:3px 10px 3px 0;white-space:nowrap;width:80px}
  .wf-risk td{padding:3px 0}
  .wf-card .options{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea{width:100%;box-sizing:border-box}
</style>`;

const keys = (c: Column) =>
  [
    c.pk ? `<span class="wf-key wf-pk">PK</span>` : "",
    c.unique ? `<span class="wf-key wf-uq">UQ</span>` : "",
    c.fk ? `<span class="wf-key wf-fk">FK → ${esc(c.fk.table)}</span>` : "",
  ].join("");

/** Step 2, `schema-<slug>-map.html`: lanes per schema, a box per table, a row per column, relations as lines (≤ 12 tables). */
export function mapScreen(title: string, lanes: string[], tables: Table[], why: string): string {
  const at = new Map<string, { x: number; y: number }>();
  for (const [i, lane] of lanes.entries()) {
    let y = BOX.top;
    for (const t of tables.filter((t) => t.schema === lane)) {
      at.set(t.name, { x: i * LANE_W + BOX.x, y });
      y += boxHeight(t) + BOX.gap;
    }
  }
  const height = Math.max(...tables.map((t) => at.get(t.name)!.y + boxHeight(t))) + 18;
  const rowY = (t: Table, column: string) => at.get(t.name)!.y + BOX.head + t.columns.findIndex((c) => c.name === column) * BOX.row + BOX.row / 2;
  const byName = new Map(tables.map((t) => [t.name, t]));
  // A relation runs from the foreign key's row to the key it references: across lanes edge to edge,
  // within a lane as a bracket out of the right edge.
  const rels = tables.flatMap((t, i) =>
    t.columns.flatMap((c, j) => {
      if (!c.fk) return [];
      const to = byName.get(c.fk.table)!;
      const [a, z] = [at.get(t.name)!, at.get(to.name)!];
      const [y1, y2] = [rowY(t, c.name), rowY(to, c.fk.column)];
      if (a.x === z.x) {
        const out = a.x + BOX.w + 4 + ((i + j) % 3) * 4;
        return [`<path d="M${a.x + BOX.w} ${y1} H${out} V${y2} H${z.x + BOX.w + 1}" marker-end="url(#wf-head)"/>`];
      }
      const [x1, x2] = z.x < a.x ? [a.x, z.x + BOX.w + 1] : [a.x + BOX.w, z.x - 1];
      const mid = (x1 + x2) / 2;
      return [`<path d="M${x1} ${y1} H${mid} V${y2} H${x2}" marker-end="url(#wf-head)"/>`];
    }),
  );
  const box = (t: Table) => {
    const p = at.get(t.name)!;
    const id = `n-${slug(t.name)}`;
    return `<div class="wf-table" id="${id}" style="top:${p.y}px;height:${boxHeight(t)}px"><header><b>${esc(t.name)}</b><small title="${esc(t.source)}">${esc(t.source)}</small></header><ul>${t.columns
      .map((c) => `<li class="wf-col" id="${id}--${slug(c.name)}"><span>${esc(c.name)}${c.nullable ? "?" : ""}</span><i>${esc(c.type)}${keys(c)}</i></li>`)
      .join("")}</ul></div>`;
  };
  const lane = (l: string, i: number) =>
    `<section class="wf-lane" id="l-${slug(l)}" style="left:${i * LANE_W}px"><h3>${esc(l)}</h3>\n${tables.filter((t) => t.schema === l).map(box).join("\n")}\n</section>`;
  return `${SCHEMA_STYLE}
<h2>${title}</h2>
<p class="subtitle">Comment on a table or column to split it or ask about it; draw an arrow from a column to another table or a lane to move it, or from one table to another to merge them.</p>
<div class="recommend"><b>What I would change:</b> ${why}</div>
<div class="wf-legend"><span><span class="wf-key wf-pk">PK</span> primary key</span><span><span class="wf-key wf-uq">UQ</span> unique</span><span><span class="wf-key wf-fk">FK → T</span> references T; the line ends at the key</span><span><code>name?</code> nullable</span></div>
<div class="wf-er" style="width:${lanes.length * LANE_W}px;height:${height}px">
${lanes.map(lane).join("\n")}
<svg class="wf-rels" width="100%" height="100%"><defs><marker id="wf-head" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" fill="#4a6fa5" stroke="none"/></marker></defs>${rels.join("")}</svg>
</div>`;
}

export type Change = { k: number; title: string; reading?: string; sql: string; readers: string[]; risk: { lock: string; backfill: string; loss: string; rollback: string }; rec: "do" | "change" | "drop" };

const option = (value: string, letter: string, title: string, body: string, rec: boolean) =>
  `<div class="option" data-choice="${value}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended" data-confidence="medium">Recommended</span>' : ""}</h3><p>${body}</p></div></div>`;

const changeCard = (c: Change) => `
<section class="wf-card" id="c${c.k}">
  <h3 class="wf-title">c${c.k}. ${c.title}</h3>
  ${c.reading ? `<p>${c.reading}</p>` : ""}
  <p><b>Draft migration</b> (not run; it goes in the record):</p>
  <pre>${esc(c.sql)}</pre>
  <p><b>Code that reads these columns:</b></p>
  <ul>${c.readers.map((r) => `<li><code>${esc(r)}</code></li>`).join("")}</ul>
  <table class="wf-risk">
    <tr><th>Lock</th><td>${c.risk.lock}</td></tr>
    <tr><th>Backfill</th><td>${c.risk.backfill}</td></tr>
    <tr><th>Data loss</th><td>${c.risk.loss}</td></tr>
    <tr><th>Rollback</th><td>${c.risk.rollback}</td></tr>
  </table>
  <div class="options">
    ${option(`c${c.k}-do`, "D", "Do", "Plan it as drafted.", c.rec === "do")}
    ${option(`c${c.k}-change`, "C", "Change", "Say how in the note.", c.rec === "change")}
    ${option(`c${c.k}-drop`, "X", "Drop", "Leave the schema as it is.", c.rec === "drop")}
  </div>
  <label class="wf-note">Note<textarea name="c${c.k}-note" rows="1"></textarea></label>
</section>`;

/** Step 3, `schema-<slug>-changes.html`: one card per change, with its draft SQL, readers and risk. */
export const changesScreen = (why: string, changes: Change[]) => `${SCHEMA_STYLE}
<h2>Schema changes</h2>
<p class="subtitle">Pick per card. A card with no pick takes the recommended one. Nothing runs: the SQL is a draft for the record.</p>
<div class="recommend"><b>My recommendation:</b> ${why}</div>
${changes.map(changeCard).join("\n")}`;

// The fixture's tables, as the e2e parses them from prisma/schema.prisma and migrations/*.sql.
export const LANES = ["accounts", "shop", "reporting"];
const P = "prisma/schema.prisma";
export const TABLES: Table[] = [
  {
    name: "User",
    schema: "accounts",
    source: `${P}:12`,
    columns: [
      { name: "id", type: "Int", pk: true },
      { name: "email", type: "String", unique: true },
      { name: "name", type: "String", nullable: true },
      { name: "createdAt", type: "DateTime" },
    ],
  },
  {
    name: "Session",
    schema: "accounts",
    source: `${P}:23`,
    columns: [
      { name: "id", type: "String", pk: true },
      { name: "userId", type: "Int", fk: { table: "User", column: "id" } },
      { name: "expiresAt", type: "DateTime" },
    ],
  },
  {
    name: "Product",
    schema: "shop",
    source: `${P}:32`,
    columns: [
      { name: "id", type: "Int", pk: true },
      { name: "sku", type: "String", unique: true },
      { name: "name", type: "String" },
      { name: "priceCents", type: "Int" },
    ],
  },
  {
    name: "Order",
    schema: "shop",
    source: `${P}:42`,
    columns: [
      { name: "id", type: "Int", pk: true },
      { name: "userId", type: "Int", fk: { table: "User", column: "id" } },
      { name: "status", type: "String" },
      { name: "totalCents", type: "Int" },
      { name: "shippingStreet", type: "String" },
      { name: "shippingCity", type: "String" },
      { name: "shippingZip", type: "String" },
      { name: "createdAt", type: "DateTime" },
    ],
  },
  {
    name: "OrderItem",
    schema: "shop",
    source: `${P}:57`,
    columns: [
      { name: "id", type: "Int", pk: true },
      { name: "orderId", type: "Int", fk: { table: "Order", column: "id" } },
      { name: "productId", type: "Int", fk: { table: "Product", column: "id" } },
      { name: "quantity", type: "Int" },
      { name: "priceCents", type: "Int" },
    ],
  },
  {
    name: "daily_sales",
    schema: "reporting",
    source: "migrations/001_reporting.sql, 002_refunds.sql",
    columns: [
      { name: "day", type: "date", pk: true },
      { name: "order_count", type: "integer" },
      { name: "revenue_cents", type: "integer" },
      { name: "refund_cents", type: "integer" },
    ],
  },
  {
    name: "product_sales",
    schema: "reporting",
    source: "migrations/001_reporting.sql",
    columns: [
      { name: "day", type: "date", pk: true, fk: { table: "daily_sales", column: "day" } },
      { name: "product_id", type: "integer", pk: true },
      { name: "units", type: "integer" },
    ],
  },
];
export const MAP_WHY =
  "index <code>Order.userId</code> and <code>OrderItem.orderId</code>: Postgres does not index a foreign key by itself, and <code>ordersOf</code> filters on <code>userId</code>. And <code>Order</code> holds two things, the order and where it ships: the address could be its own table.";

/** After the user's arrow and comment on the map: the three changes, in the order to run them. */
export const ADDRESS_SQL = `-- Migration 1: additive
CREATE TABLE accounts."Address" (
  "id"     SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES accounts."User"("id"),
  "street" TEXT NOT NULL,
  "city"   TEXT NOT NULL,
  "zip"    TEXT NOT NULL
);
ALTER TABLE shop."Order" ADD COLUMN "shippingAddressId" INTEGER REFERENCES accounts."Address"("id");

-- Backfill: one address per user and distinct address
INSERT INTO accounts."Address" ("userId", "street", "city", "zip")
SELECT DISTINCT "userId", "shippingStreet", "shippingCity", "shippingZip" FROM shop."Order";
UPDATE shop."Order" o SET "shippingAddressId" = a."id"
FROM accounts."Address" a
WHERE a."userId" = o."userId" AND a."street" = o."shippingStreet"
  AND a."city" = o."shippingCity" AND a."zip" = o."shippingZip";

-- Migration 2: later, once no code reads the old columns
ALTER TABLE shop."Order" ALTER COLUMN "shippingAddressId" SET NOT NULL;
ALTER TABLE shop."Order" DROP COLUMN "shippingStreet", DROP COLUMN "shippingCity", DROP COLUMN "shippingZip";`;

export const INDEX_SQL = `-- One statement per migration file: CONCURRENTLY cannot run in a transaction block
CREATE INDEX CONCURRENTLY "Order_userId_idx" ON shop."Order" ("userId");
CREATE INDEX CONCURRENTLY "OrderItem_orderId_idx" ON shop."OrderItem" ("orderId");

-- schema.prisma: @@index([userId]) on Order, @@index([orderId]) on OrderItem`;

export const BIGINT_SQL = `ALTER TABLE reporting.daily_sales ALTER COLUMN revenue_cents TYPE bigint;`;

export const CHANGES: Change[] = [
  {
    k: 1,
    title: "Move the shipping address from <code>Order</code> into a new <code>accounts.Address</code>",
    reading: "Your arrow runs from <code>Order.shippingStreet</code> to the <code>accounts</code> lane: I read it as a new table there, owned by <code>User</code>, with <code>Order</code> keeping a reference so old orders keep the address they shipped to.",
    sql: ADDRESS_SQL,
    readers: ["src/orders/create.js:8", "src/orders/create.js:9", "src/orders/create.js:10", "src/orders/ship.js:2"],
    risk: {
      lock: "<code>ADD COLUMN</code> with no default is a quick metadata change. The <code>UPDATE</code> takes a row lock on every order once.",
      backfill: "Every row of <code>Order</code>; batch the <code>UPDATE</code> by id range on a large table.",
      loss: "None in migration 1. Migration 2 drops the three columns: run it only after <code>create.js</code> and <code>ship.js</code> read the address.",
      rollback: "Before migration 2: drop <code>shippingAddressId</code> and <code>Address</code>. After it, only a restore brings the columns back.",
    },
    rec: "do",
  },
  {
    k: 2,
    title: "Index <code>Order.userId</code> and <code>OrderItem.orderId</code>",
    sql: INDEX_SQL,
    readers: ["src/accounts/history.js:3", "src/orders/create.js:3", "src/orders/create.js:6"],
    risk: {
      lock: "None that blocks writes: <code>CONCURRENTLY</code> builds alongside them, slower than a plain index.",
      backfill: "None.",
      loss: "None.",
      rollback: '<code>DROP INDEX CONCURRENTLY shop."Order_userId_idx"</code>, and the same for the other.',
    },
    rec: "do",
  },
  {
    k: 3,
    title: "Widen <code>daily_sales.revenue_cents</code> to <code>bigint</code>",
    reading: "From your comment: <code>integer</code> stops at 2,147,483,647 cents, about 21 million a day.",
    sql: BIGINT_SQL,
    readers: ["src/reports/daily.js:4"],
    risk: {
      lock: "Rewrites the table under an <code>ACCESS EXCLUSIVE</code> lock: reads wait too. One row per day, so it is short.",
      backfill: "None; the rewrite keeps the values.",
      loss: "None.",
      rollback: "<code>TYPE integer</code> again, while every value still fits.",
    },
    rec: "do",
  },
];
export const CHANGES_WHY = "<b>Do</b> c2 first, it is safe on its own; then c1 in two migrations, the drop only once the code reads the new table. c3 is cheap now and costly once the table is big.";
