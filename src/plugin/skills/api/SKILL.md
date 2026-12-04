---
name: api
description: Change an HTTP API with the user in vc's pane - its endpoints as boxes with their shapes, two to four designs to pick or mix per endpoint, a contract of method, path, shapes and status codes agreed row by row, then the build checked against it with requests to localhost on a ✓/✗ board. Edits nothing before the contract is agreed. Use for /vc:api, "change this endpoint", "add paging to the orders API", "design the API for X", "make the API return Y".
argument-hint: <route, resource or OpenAPI file>
---

# /vc:api: an HTTP API change, from its shapes to a checked build

The user named a route (`GET /orders`), a resource (`orders`) or an OpenAPI file in the arguments, usually with the change they want. With no arguments, ask in chat which API and what should change, and wait for the answer. Steps 2, 3 and 4 are screens (`../_shared/screens.md`, Opening); step 5's board does not block.

Edit no project file and run nothing that writes before the contract in step 4 is `agreed`. Every request in step 5 goes to `localhost`, `127.0.0.1` or `[::1]` only, never to a host from the OpenAPI `servers` list or the user's config, and runs only as the design screen showed it.

## Every screen

- Follow `../_shared/screens.md`: the prefix is `api-<slug>-`, where `<slug>` names the resource or route in a few words (`api-orders-endpoints.html`).
- Ids: `n-<method>-<path>` for an endpoint's box and `data-part` name, the path as a slug with its parameters as words (`n-get-orders`, `n-get-orders-id` for `GET /orders/{id}`); the part name drops the `n-` (`data-part="get-orders"`). The same endpoint keeps its id on every screen and version, and its contract row's `id` is the part name. `c<k>` is a check card, `<k>` the contract row's number.

## Steps

0. **Resume.** Follow `../_shared/resume.md`: skill `api`, slug `<slug>`, and the OpenAPI file and route handler files for `mcp__vc__why`. When the record has an agreed contract and a check board with open ✗ rows, start at step 5 with those rows.
1. **Read.** In one or two Bash calls, all reads:
   - The OpenAPI file when there is one (`openapi.json`, `openapi.yaml` or `swagger.json` at the root or under `docs/`; the argument wins): per path and method, the parameters, the request body, and each response's status and schema, with `$ref` resolved.
   - Without one, the route handlers: `rg -n "\b(app|router|server)\.(get|post|put|patch|delete)\(|createServer|@(Get|Post|Put|Patch|Delete)\(|@app\.(get|post|put|patch|delete)"`, then read each handler for its parameters, body and the statuses it sends.
   - The callers: `rg -l "<path>"` outside the handlers (clients, apps, tests), so a breaking change names who it breaks.
   - How the repo runs: its start or dev script and the port setting (`PORT`), for step 5.
2. **Endpoints** (`api-<slug>-endpoints.html`).
   - One box per endpoint the change touches, and the ones next to it on the same resource: `<div class="wf-endpoint" id="n-get-orders">` with method and path, the parameters, the request body shape, one line per response status with its shape, and the callers by file. At most 24 boxes; group the rest by resource.
   - A `<textarea name="change">` with the change as you understood it from the arguments.
   - One line under the title: comment on an endpoint to say what must not change or who depends on it; draw an arrow from one endpoint to another to move a field or merge them; correct the change below.
   - The send: the comments and arrows are constraints on step 3's designs; `change` is the change.
3. **Designs** (`api-<slug>-options.html`). Two to four designs in one `.options`, one per option.
   - Each design shows each endpoint it touches as a block with `data-part="<method>-<path>"` and the same names in every design, so the user can take one endpoint's design from another (*Markup*): the request (parameters, body) and each response status with its shape. Mark breaking changes, and name the callers from step 1 they break.
   - `data-criteria="Compatibility, Client effort, Consistency"` or the trade-offs that matter here.
   - The how-to above the recommendation (`../_shared/screens.md`), the recommendation block, and the recommended design marked (*Every option screen carries a recommendation*).
   - A result with a `mix`: follow `../_shared/mix.md`. The combined design is a new version of this screen (`api-<slug>-options-v2.html`).
4. **Contract.**
   - First the agreed design (`api-<slug>-design.html`): one box per endpoint as in step 2 with the picked shapes, and under it the check plan: the command that starts the API on a free local port, then each request step 5 sends, as an exact `curl` to `http://127.0.0.1:<port>`, one or more per endpoint so each status code in its row is hit, with the status and top-level fields it expects. A request that writes (POST, PUT, PATCH, DELETE) is marked as one. Wait for a plain send: it approves the design and exactly those requests.
   - Then call `mcp__vc__submit_contract` with `screen: "api-<slug>-design.html"` and one row per endpoint, in the design's order:

     | Row field | Holds | Example |
     | --- | --- | --- |
     | `id` | the part name | `get-orders` |
     | `region` | the path | `/orders` |
     | `label` | method and path | `GET /orders` |
     | `content` | the request and the success response's shape | `?cursor, ?limit 1–50 → {items: Order[], next: string \| null}` |
     | `look` | every status code, with the error shape | `200; 400 {error}` |
     | `lines` | the success body's top-level fields; 0 for a bare array or no body | `2` |
     | `replaces` | the old shape, or `new`, or `unchanged` | `Order[], no paging` |

     Leave out `selector`: there is no page to probe. Pass `topic` (`<slug>-api`). Fix the rows with notes and submit again until the state is `agreed`.
5. **Build, then check.** Build what the contract says: the handlers, the OpenAPI file (its shapes and statuses as agreed), and the repo's tests for these endpoints. Then:
   - Start the API as the design screen showed it and wait for it to listen. Show the check board (`api-<slug>-check.html`, `wait: false`) before the first request: one table row per request, grouped by contract row (`r<k>`), with the exact `curl`, the expected status and fields, and an empty result.
   - Send each request as shown (`curl -sS -X <method> -H 'content-type: application/json' --data '<body>' -w '\n%{http_code}' <url>`), and keep the board current with `mcp__vc__update_screen`: the status and top-level fields it got, and ✓ when both match the row, else ✗ with what differs. A row is ✓ when all its requests are. Or run the repo's own contract tests when it has them, and map each result to its row.
   - Stop the API when the requests are done, and leave no data it wrote in the tree (`git status`).
   - Each ✗ row gets an item card on the board (`../_shared/cards.md`): prefix `c`, verdicts **Fix** and **Accept** (`c1-fix`, `c1-accept`), **Fix** recommended, and the note field `c1-note`. Fix the build for each **Fix**, never the contract, and run the check again as a new version of the board (`-v2`). An **Accept** needs the user's note and goes to the record as accepted. All rows ✓ or accepted: the board says so; a plain send ends the step.
   - vc's Stop hook asks once for a Compare when a turn ends with the contract agreed or built: answer that this contract is checked on the board, not with `compare_screen`, which compares pixels, and do not call it. The contract chip stays at Built.
6. **Record.** Save it with `mcp__vc__save_skill_record` (`../_shared/record.md`): skill `api`, slug `<slug>`. Besides the sections: the endpoints before, the design picked and any mix, each contract row as agreed, each check request with its result, the ✗ rows accepted with their notes, and the callers a breaking change touches. Save it again after the contract is agreed and after each check board.
   - Then say in chat what changed, which rows are ✓, which ✗ were accepted, and which callers need an update.

## Sources

- Tools: `mcp__vc__show_screen`, `mcp__vc__update_screen`, `mcp__vc__submit_contract`, `mcp__vc__why`, `mcp__vc__skip_combined_mockup`, `mcp__vc__save_skill_record`, `mcp__vc__read_skill_record` (vc's MCP server, `src/server/screens/show-screen.ts`).
- App prompt sections: *show_screen*, *Markup*, *Every option screen carries a recommendation*, *Decision records* (`src/server/agent/prompt.md`).
- Shared parts: `../_shared/screens.md`, `resume.md`, `cards.md`, `mix.md`, `record.md`.
- Contract rows and their fields: `src/server/decisions/contract.ts`, `ContractRowSchema`; the Stop hook's reminder: `ContractStore.stopCheck`.
- OpenAPI 3: `paths.<path>.<method>` with `parameters`, `requestBody` and `responses.<status>.content.<type>.schema`, and `components.schemas` for `$ref`.
