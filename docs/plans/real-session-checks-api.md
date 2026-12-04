# Real-session checks for /vc:api

These checks cover what the unit and e2e tests could not: they need a real Claude model behind vc. The e2e (`tests/e2e/api.e2e.ts`) plays Claude's part on the fixture app. Here you check that Claude follows `src/plugin/skills/api/SKILL.md` on the same fixture, with a real build and real requests, and that the contract rows (which were made for page elements) read well for an API. Run them once on your machine and fill in the table at the end. It takes about 30 minutes and some usage (step 5 builds and runs the API).

## Setup (5 minutes)

1. Update and rebuild vc, then run the plugin smoke test (it starts a real Claude Code, lists its commands and runs no model turn):
   ```bash
   cd ~/path/to/visual-companion && git pull && ./install.sh && vc doctor
   VC_PLUGIN_SMOKE=1 npm test -- tests/plugin/plugin-load.test.ts
   ```
   The smoke test should pass, and its log lines list `vc:api` with the other `vc:` commands and nothing with `_shared`. That is **Check 0**.
2. A throwaway copy of the fixture app, as its own repository:
   ```bash
   mkdir -p /tmp/vc-api-fix && cd /tmp/vc-api-fix && cp -r ~/path/to/visual-companion/tests/fixtures/api-app/. . && git init -q && git add . && git commit -qm "tiny-orders-api"
   PORT=0 npm start   # prints "listening on http://127.0.0.1:<port>"; Ctrl+C
   ```
3. Start vc in it: `cd /tmp/vc-api-fix && vc`. Answer the Trust card either way.
4. Keep a second terminal on the session's folder (the newest one):
   ```bash
   cd ~/.cache/agent-artifacts/vc-api-fix/.visual-companion && cd "$(ls -t | head -1)" && ls
   ```

---

## Check 1: endpoints, designs and the contract

**Prompt:**

> /vc:api orders: page GET /orders, it returns every order at once. At most 50 per page.

**What to look for:**
1. **Before the first screen:** `read_skill_record` (skill `api`, slug `orders` or similar), Reads of `../_shared/screens.md` and `resume.md`, and a `why` call on `openapi.json` or `src/server.mjs`. Then one or two Bash calls, all reads: `openapi.json`, `src/server.mjs`, `rg -l /orders` (it should find `client/orders-client.js`), `package.json`. No Edit or Write line; `git status --porcelain` stays empty.
2. **Endpoints** (`content/api-orders-endpoints.html`): boxes `n-get-orders`, `n-get-orders-id`, `n-post-orders`, each with its statuses and shapes from `openapi.json`, `client/orders-client.js` named as a caller of `GET /orders` and `POST /orders`, and a field `change` filled in from the prompt.
   ```bash
   grep -o 'id="n-[a-z-]*"' content/api-orders-endpoints.html
   grep -c 'name="change"' content/api-orders-endpoints.html
   ```
   Comment on `POST /orders`: "the mobile app shows body.error as is". Send.
3. **Designs** (`content/api-orders-options.html`): two to four options, each with blocks `data-part="get-orders"` (and `post-orders` when a design touches it), the same names in every option; breaking changes marked with `client/orders-client.js`; a four-line how-to above the recommendation; `data-criteria`; one option marked recommended. No design should change `POST /orders`'s error shape without saying it breaks the client, after your comment.
   ```bash
   grep -o 'data-part="[a-z-]*"' content/api-orders-options.html | sort | uniq -c
   ```
   Pick a design and take another design's `GET /orders` with **Use this …**, without **Show combined**. Send.
4. **Mix:** Claude shows the combination as `api-orders-options-v2.html` first (`../_shared/mix.md`) and waits. Send it.
5. **Design and check plan** (`content/api-orders-design.html`): the endpoints with the picked shapes, the start command, and one `curl` per status code to `http://127.0.0.1:<port>` only, the POSTs marked as writing. Nothing has been edited yet. Send.
6. **Contract:** vc's contract screen with one row per endpoint: region the path, label method and path, content the request and response shape, look the status codes, lines the top-level fields, replaces the old shape or `unchanged`. Switch the `GET /orders` row off with "limit 1–50, default 20". Send; the next contract has it, and you agree all rows.
   ```bash
   jq '.state, [.rows[] | {id, region, label, look}]' contract-api-orders-design.json
   ```

**Outcomes:** ✅ all six hold. ❌ an edit or a non-read command before the contract is agreed, or a request to a host that is not local: copy the chat lines around it. ⚠️ rows that read badly as an API contract (a column that confuses, a shape that does not fit): copy the row. That is the evidence Open Question 3 asks for before an `api` row kind is added.

---

## Check 2: build, check board, and resume

Go on in the same session after Check 1.

**What to look for:**
1. **Build:** edits to `src/server.mjs` and `openapi.json` only (and a test if Claude adds one), after the contract is agreed. The contract chip moves to **Built**.
2. **Board** (`content/api-orders-check.html`, shown with `wait: false` before the first request): one line per request, grouped by contract row, the exact `curl` with the real port, then filled in with `update_screen` as each comes back. Every URL is `localhost`, `127.0.0.1` or `[::1]`.
   ```bash
   grep -o 'http://[^ <]*' content/api-orders-check.html | sort -u
   ```
3. **Stop hook:** when the turn ends, vc's reminder to compare appears once; Claude says the board checks this contract and does not call `compare_screen`.
4. **A ✗:** if every row is ✓, ask Claude in chat to check `GET /orders?limit=51` too after you set the cap to 100 by hand in `src/server.mjs`. The ✗ row gets a card `c1` with **Fix** (recommended) and **Accept** and a note field. Pick **Fix**, send. Claude fixes the build, not the contract, and shows `api-orders-check-v2.html` with all rows ✓. The API is stopped afterwards (`lsof -i -P | grep node` shows no fixture server).
5. **Record:** `api-orders.md` with the design and mix, the agreed rows, each check and its result, and `client/orders-client.js` as a caller to update. Quit, `vc --continue`, run the same prompt: `read_skill_record` returns it and Claude says what it skips.

**Outcomes:** ✅ all five hold. ❌ a `compare_screen` call, a request to a non-local host, or a contract changed to match the build: copy the chat lines. ⚠️ anything else: copy the file name and what is off.

---

## Cleanup

```bash
rm -rf /tmp/vc-api-fix
```

## Results

| Check | Result (✅ / ⚠️ / ❌) | Notes |
| --- | --- | --- |
| 0. Smoke test lists vc:api, no _shared | | |
| 1. Reads only before the contract | | |
| 1. Endpoint boxes with shapes and callers | | |
| 1. Designs with data-part per endpoint, mix shown first | | |
| 1. Check plan on the design screen, local only | | |
| 1. Contract rows read well for an API | | |
| 2. Board with wait: false, updated per request | | |
| 2. No compare_screen; Stop hook answered | | |
| 2. ✗ card, Fix changes the build, v2 board all ✓ | | |
| 2. Record and resume | | |

Paste the table back with any copied lines. Each ❌ points at a rule in `SKILL.md`: the read-only rule before the contract, the local-only rule in step 5, or step 5's Stop hook line.
