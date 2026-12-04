/**
 * /vc:api's screens on the fixture app (`tests/fixtures/api-app`), in the markup its SKILL.md asks for:
 * endpoint boxes `n-<method>-<path>`, designs with one `data-part` per endpoint (`_shared/mix.md`), the
 * agreed design with its check plan, and the ✓/✗ check board with a card `c<k>` per ✗ row
 * (`_shared/cards.md`). The e2e and the docs screenshots both use them.
 */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const API_STYLE = `<style>
  .wf-endpoints{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
  .wf-endpoint{background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:8px;padding:10px 12px;font-size:13px}
  .wf-endpoint h3,.wf-api h4{margin:0 0 6px;font-size:14px;font-family:ui-monospace,monospace}
  .wf-m{display:inline-block;min-width:44px;font-size:11px;font-weight:700;border-radius:4px;padding:1px 6px;margin-right:6px;color:#fff;background:#1e7e34;text-align:center}
  .wf-m.post{background:#b26a00}
  .wf-endpoint dl,.wf-api dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 8px;margin:0}
  .wf-endpoint dt,.wf-api dt{color:#6e6e73;font-family:ui-monospace,monospace;font-size:12px}
  .wf-endpoint dd,.wf-api dd{margin:0;font-family:ui-monospace,monospace;font-size:12px;overflow-wrap:anywhere}
  .wf-callers{margin-top:6px;color:#6e6e73;font-size:12px}
  .wf-api{background:#fff;color:#1d1d1f;border:1px solid var(--border);border-radius:6px;padding:8px 10px;margin:6px 0}
  .wf-break{display:inline-block;font-size:11px;font-weight:600;color:#b3261e;margin-left:6px}
  .wf-same{display:inline-block;font-size:11px;color:#6e6e73;margin-left:6px}
  .wf-plan{font-size:13px}
  .wf-plan pre,.wf-check pre{font-family:ui-monospace,monospace;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
  .wf-check{width:100%;border-collapse:collapse;font-size:13px;background:#fff;color:#1d1d1f;table-layout:fixed}
  .wf-check th,.wf-check td{border-bottom:1px solid #e5e5ea;padding:6px 8px;text-align:left;vertical-align:top}
  .wf-check th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#6e6e73}
  .wf-check col.c-row{width:120px}.wf-check col.c-exp,.wf-check col.c-got{width:150px}.wf-check col.c-ok{width:44px}
  .wf-check .wf-row td{background:#f5f5f7;font-weight:600}
  .wf-ok{color:#1e7e34;font-weight:700}.wf-bad{color:#b3261e;font-weight:700}.wf-wait{color:#6e6e73}
  .wf-status{font-size:14px;margin:6px 0 12px}
  .wf-card{background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin:14px 0}
  .wf-card h3.wf-title{margin:0 0 6px;font-size:15px}
  .wf-card p{font-size:13px;margin:4px 0}
  .wf-card .options{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
  .wf-note{display:block;margin-top:8px;font-size:13px}
  .wf-note textarea,.wf-field textarea{width:100%;box-sizing:border-box}
  .wf-field{display:block;margin-top:16px}
</style>`;

export type Endpoint = { id: string; method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; request: string; responses: [string, string][]; callers: string[] };

const method = (m: string) => `<span class="wf-m ${m.toLowerCase()}">${m}</span>`;
const shapes = (request: string, responses: [string, string][]) =>
  `<dl>${request ? `<dt>request</dt><dd>${esc(request)}</dd>` : ""}${responses.map(([s, shape]) => `<dt>${s}</dt><dd>${esc(shape)}</dd>`).join("")}</dl>`;

const endpointBox = (e: Endpoint) => `<div class="wf-endpoint" id="n-${e.id}"><h3>${method(e.method)}${esc(e.path)}</h3>
${shapes(e.request, e.responses)}
${e.callers.length ? `<div class="wf-callers">Called from ${e.callers.map((c) => `<code>${esc(c)}</code>`).join(", ")}</div>` : ""}</div>`;

/** Step 2, `api-<slug>-endpoints.html`: one box per endpoint with its shapes and callers, and the change. */
export function endpointsScreen(resource: string, endpoints: Endpoint[], change: string): string {
  return `${API_STYLE}
<h2>The ${esc(resource)} API today</h2>
<p class="subtitle">Comment on an endpoint to say what must not change or who depends on it; draw an arrow from one endpoint to another to move a field; correct the change below.</p>
<div class="wf-endpoints">
${endpoints.map(endpointBox).join("\n")}
</div>
<label class="wf-field section"><div class="label">The change</div><textarea name="change" rows="2">${esc(change)}</textarea></label>`;
}

export type Part = { request: string; responses: [string, string][]; breaking?: string };
export type Design = { value: string; letter: string; title: string; body: string; rec?: boolean; parts: Record<string, Part> };

const partBlock = (name: string, label: string, p: Part, design: string) => `<div class="wf-api" data-part="${name}" id="${name}-${design}"><h4>${esc(label)}${p.breaking ? `<span class="wf-break">Breaking: ${esc(p.breaking)}</span>` : '<span class="wf-same">Compatible</span>'}</h4>
${shapes(p.request, p.responses)}</div>`;

/** Step 3, `api-<slug>-options.html`: two to four designs, one `data-part` per endpoint they touch. */
export function optionsScreen(resource: string, labels: Record<string, string>, designs: Design[], why: string): string {
  const option = (d: Design) => `<div class="option" data-choice="${d.value}"><div class="letter">${d.letter}</div><div class="content"><h3>${esc(d.title)}${d.rec ? ' <span class="recommended" data-confidence="medium">Recommended</span>' : ""}</h3><p>${d.body}</p>
${Object.entries(d.parts)
  .map(([name, p]) => partBlock(name, labels[name]!, p, d.value))
  .join("\n")}</div></div>`;
  return `${API_STYLE}
<h2>${esc(resource)}: how should the API change?</h2>
<ol class="subtitle">
<li>Pick one design.</li>
<li>Rate it on the rating rows.</li>
<li>Take one endpoint from another design with its "Use this …" button (${Object.values(labels)
    .map((l) => `<code>${esc(l)}</code>`)
    .join(", ")}).</li>
<li>Send.</li>
</ol>
<div class="recommend"><b>My recommendation: ${designs.find((d) => d.rec)?.letter ?? "A"}.</b> ${why}</div>
<div class="options" data-criteria="Compatibility, Client effort, Consistency">
${designs.map(option).join("\n")}
</div>`;
}

export type Check = { row: number; id: string; label: string; curl: string; writes?: boolean; expect: { status: number; fields: string[] }; got?: { status: number; fields: string[] } | null };

const fields = (f: string[]) => (f.length ? `{${f.join(", ")}}` : "[ ]");
export const passed = (c: Check) => Boolean(c.got && c.got.status === c.expect.status && c.got.fields.join(",") === c.expect.fields.join(","));

/** Step 4, `api-<slug>-design.html`: the agreed shapes and the check plan the send approves. */
export function designScreen(resource: string, endpoints: Endpoint[], start: string, checks: Check[]): string {
  return `${API_STYLE}
<h2>${esc(resource)}: the agreed design</h2>
<p class="subtitle">Send approves these shapes and exactly the requests below; the contract comes next.</p>
<div class="wf-endpoints">
${endpoints.map((e) => endpointBox({ ...e, callers: [] })).join("\n")}
</div>
<div class="section wf-plan"><div class="label">Check plan, after the build: only 127.0.0.1</div>
<p>Start: <code>${esc(start)}</code></p>
<table class="wf-check"><colgroup><col class="c-row"><col><col class="c-exp"></colgroup>
<thead><tr><th>Row</th><th>Request</th><th>Expects</th></tr></thead><tbody>
${checks.map((c) => `<tr><td>r${c.row} ${esc(c.label)}${c.writes ? "<br><small>writes</small>" : ""}</td><td><pre>${esc(c.curl)}</pre></td><td>${c.expect.status} ${esc(fields(c.expect.fields))}</td></tr>`).join("\n")}
</tbody></table></div>`;
}

const checkCard = (row: number, label: string, what: string) => `
<section class="wf-card" id="c${row}">
  <h3 class="wf-title">c${row}. ✗ <code>${esc(label)}</code></h3>
  <p>${what}</p>
  <div class="options">
    <div class="option" data-choice="c${row}-fix"><div class="letter">F</div><div class="content"><h3>Fix <span class="recommended" data-confidence="high">Recommended</span></h3><p>Change the build to match the row, then check again.</p></div></div>
    <div class="option" data-choice="c${row}-accept"><div class="letter">A</div><div class="content"><h3>Accept</h3><p>Keep the build as it is; say why in the note.</p></div></div>
  </div>
  <label class="wf-note">Note<textarea name="c${row}-note" rows="1"></textarea></label>
</section>`;

/** Step 5, `api-<slug>-check.html` (`wait: false`): one line per request, ✓/✗ per row, a card per ✗ row once done. */
export function checkBoard(resource: string, checks: Check[], version = ""): string {
  const done = checks.every((c) => c.got !== undefined);
  const rows = [...new Set(checks.map((c) => c.row))];
  const bad = rows.filter((r) => checks.some((c) => c.row === r && c.got !== undefined && !passed(c)));
  const cell = (c: Check) =>
    c.got === undefined
      ? '<td class="wf-wait">…</td><td class="wf-wait">…</td>'
      : c.got === null
        ? '<td class="wf-bad">no answer</td><td class="wf-bad">✗</td>'
        : `<td>${c.got.status} ${esc(fields(c.got.fields))}</td><td class="${passed(c) ? "wf-ok" : "wf-bad"}">${passed(c) ? "✓" : "✗"}</td>`;
  const body = rows
    .map((r) => {
      const of = checks.filter((c) => c.row === r);
      const mark = of.some((c) => c.got === undefined) ? '<span class="wf-wait">…</span>' : of.every(passed) ? '<span class="wf-ok">✓</span>' : '<span class="wf-bad">✗</span>';
      return `<tr class="wf-row" id="r${r}"><td colspan="3">r${r} ${esc(of[0]!.label)}</td><td>${mark}</td></tr>\n${of.map((c) => `<tr><td><pre>${esc(c.curl)}</pre></td><td>${c.expect.status} ${esc(fields(c.expect.fields))}</td>${cell(c)}</tr>`).join("\n")}`;
    })
    .join("\n");
  const ran = checks.filter((c) => c.got !== undefined).length;
  const status = !done
    ? `Running: ${ran} of ${checks.length} requests sent.`
    : bad.length
      ? `Done: ${rows.length - bad.length} of ${rows.length} rows ✓. Pick Fix or Accept for each ✗ row, then Send.`
      : `Done: all ${rows.length} rows ✓. Send to finish.`;
  return `${API_STYLE}
<h2>${esc(resource)}: the build against its contract${version}</h2>
<p class="wf-status" id="status">${status}</p>
<table class="wf-check"><colgroup><col><col class="c-exp"><col class="c-got"><col class="c-ok"></colgroup>
<thead><tr><th>Request</th><th>Expects</th><th>Got</th><th></th></tr></thead><tbody>
${body}
</tbody></table>
${done ? bad.map((r) => checkCard(r, checks.find((c) => c.row === r)!.label, checks.filter((c) => c.row === r && !passed(c)).map((c) => `<code>${esc(c.curl.replace(/^curl .* (http\S+)$/, "$1"))}</code> expected ${c.expect.status}, got ${c.got ? c.got.status : "no answer"}.`).join(" "))).join("\n") : ""}`;
}

// The fixture's API: tests/fixtures/api-app/openapi.json and the client that calls it.
export const RESOURCE = "orders";
export const CHANGE = "Page GET /orders: it returns every order at once, and the list grows.";
const ORDER = "Order {id, customer, totalCents, status}";
export const ENDPOINTS: Endpoint[] = [
  { id: "get-orders", method: "GET", path: "/orders", request: "", responses: [["200", "Order[]"]], callers: ["client/orders-client.js"] },
  { id: "get-orders-id", method: "GET", path: "/orders/{id}", request: "", responses: [["200", ORDER], ["404", "{error: string}"]], callers: [] },
  { id: "post-orders", method: "POST", path: "/orders", request: "{customer, items: [{sku, qty}]}", responses: [["201", ORDER], ["400", "{error: string}"]], callers: ["client/orders-client.js"] },
];
export const LABELS = { "get-orders": "GET /orders", "post-orders": "POST /orders" };
export const DESIGNS: Design[] = [
  {
    value: "a",
    letter: "A",
    title: "Cursor pages, field errors",
    body: "Stable pages while orders are added; one error shape for every field.",
    rec: true,
    parts: {
      "get-orders": { request: "?cursor, ?limit 1–50 (default 20)", responses: [["200", "{items: Order[], next: string | null}"], ["400", "{error}"]], breaking: "client/orders-client.js reads an array" },
      "post-orders": { request: "{customer, items: [{sku, qty}]}", responses: [["201", "Order"], ["422", "{errors: [{field, message}]}"]], breaking: "client/orders-client.js reads body.error" },
    },
  },
  {
    value: "b",
    letter: "B",
    title: "Numbered pages",
    body: "Page numbers and a total, for a pager with page links.",
    parts: {
      "get-orders": { request: "?page, ?limit 1–50", responses: [["200", "{items: Order[], page, total}"], ["400", "{error}"]], breaking: "client/orders-client.js reads an array" },
      "post-orders": { request: "{customer, items: [{sku, qty}]}", responses: [["201", "Order"], ["400", "{error: string}"]] },
    },
  },
  {
    value: "c",
    letter: "C",
    title: "Keep the array",
    body: "The body stays an array; the next page is in a Link header.",
    parts: {
      "get-orders": { request: "?limit, ?offset", responses: [["200", "Order[] + Link: <…>; rel=next"]] },
      "post-orders": { request: "{customer, items: [{sku, qty}]}", responses: [["201", "Order"], ["422", "{errors: [{field, message}]}"]], breaking: "client/orders-client.js reads body.error" },
    },
  },
];
export const DESIGN_WHY =
  "A cursor keeps pages stable while orders come in, and the client change is one line. It breaks two reads in <code>client/orders-client.js</code>; take B's <code>POST /orders</code> to keep the error string the mobile app shows.";

/** The design after the pick: A's GET /orders with B's POST /orders. */
export const AGREED: Endpoint[] = [
  { ...ENDPOINTS[0]!, request: "?cursor, ?limit 1–50 (default 20)", responses: [["200", "{items: Order[], next: string | null}"], ["400", "{error: string}"]] },
  ENDPOINTS[1]!,
  ENDPOINTS[2]!,
];

/** The contract rows for AGREED, mapped as SKILL.md step 4 says. */
export const ROWS = [
  { id: "get-orders", region: "/orders", label: "GET /orders", content: "?cursor, ?limit 1–50 (default 20) → {items: Order[], next: string | null}", look: "200; 400 {error}", lines: 2, replaces: "Order[], no paging" },
  { id: "get-orders-id", region: "/orders/{id}", label: "GET /orders/{id}", content: "→ Order {id, customer, totalCents, status}", look: "200; 404 {error}", lines: 4, replaces: "unchanged" },
  { id: "post-orders", region: "/orders", label: "POST /orders", content: "{customer, items: [{sku, qty}]} → Order", look: "201; 400 {error}", lines: 4, replaces: "unchanged" },
];

const curl = (method: string, path: string, body?: string) =>
  `curl -sS -X ${method}${body ? ` -H 'content-type: application/json' --data '${body}'` : ""} -w '\\n%{http_code}' http://127.0.0.1:<port>${path}`;
const ORDER_FIELDS = ["customer", "id", "status", "totalCents"];
/** The check plan: each status code of each row hit once. `<port>` is filled in when the API is up. */
export const CHECKS: Check[] = [
  { row: 1, id: "get-orders", label: "GET /orders", curl: curl("GET", "/orders?limit=2"), expect: { status: 200, fields: ["items", "next"] } },
  { row: 1, id: "get-orders", label: "GET /orders", curl: curl("GET", "/orders?limit=51"), expect: { status: 400, fields: ["error"] } },
  { row: 2, id: "get-orders-id", label: "GET /orders/{id}", curl: curl("GET", "/orders/o1"), expect: { status: 200, fields: ORDER_FIELDS } },
  { row: 2, id: "get-orders-id", label: "GET /orders/{id}", curl: curl("GET", "/orders/nope"), expect: { status: 404, fields: ["error"] } },
  { row: 3, id: "post-orders", label: "POST /orders", curl: curl("POST", "/orders", '{"customer":"Ada","items":[{"sku":"tea","qty":2}]}'), writes: true, expect: { status: 201, fields: ORDER_FIELDS } },
  { row: 3, id: "post-orders", label: "POST /orders", curl: curl("POST", "/orders", "{}"), writes: true, expect: { status: 400, fields: ["error"] } },
];
export const START = "PORT=0 npm start";

/** The plan with the port the API printed filled in, as the board shows it. */
export const atPort = (checks: Check[], port: string): Check[] => checks.map((c) => ({ ...c, curl: c.curl.replace("<port>", port) }));
/** What the first build answers (it caps limit at 100, not 50): the e2e gets these, the docs screenshot shows them. */
export const FIRST_RUN: Check["got"][] = [
  { status: 200, fields: ["items", "next"] },
  { status: 200, fields: ["items", "next"] },
  { status: 200, fields: ORDER_FIELDS },
  { status: 404, fields: ["error"] },
  { status: 201, fields: ORDER_FIELDS },
  { status: 400, fields: ["error"] },
];
