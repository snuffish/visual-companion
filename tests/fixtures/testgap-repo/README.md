# tiny-billing

The fixture repo of `tests/e2e/testgap.e2e.ts`: invoices, tax and money formatting in `src/billing`, sessions and tokens in `src/auth`, and a generated schema in `src/generated`.

`coverage/` holds what `npm run coverage` wrote (vitest's `json-summary` and `json` reporters), with the paths made relative to this folder. The e2e builds a git history on top of these files; there is no `node_modules`, and nothing here is run.
