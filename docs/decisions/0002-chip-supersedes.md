# 0002. chip-supersedes

- **Status:** Approved
- **Date:** 2026-12-04
- **Topic:** `contract-chip`
- **Mockup:** `chip-supersedes.html` (contract version 1), copied to `0002-chip-supersedes/mockup.html`
- **Agreed at:** `6eb3fb61275b`
- **Build approved at:** `24d27a5c9ab7`
- **Machine-readable:** `0002-chip-supersedes.json`

## Decision

The mockup `chip-supersedes.html` was agreed as shown.

> The chip should say which record a save replaces, before Save to repo.

## What was built

| Region | Label | Look | Content | Lines | Replaces | Selector |
| --- | --- | --- | --- | --- | --- | --- |
| Top bar | supersedes 0003 | dark, orange text | · supersedes NNNN after Approved | 1 | nothing | `.contract-step.supersedes` |
| Top bar | Save to repo | dark, green outline | Save to repo button | 1 | nothing | `.contract-save` |

## Compare

- **Page:** `/`
- **Match when approved:** 1280 px light 67.7%

## Files

- `README.md`
- `docs/architecture.md`
- `docs/guide.md`
- `docs/images/decisions.png`
- `docs/plans/implementation_plan-vc-phase-c.md`
- `scripts/screenshots.ts`
- `src/server/agent/prompt.md`
- `src/server/cli/args.ts`
- `src/server/cli/decisions.ts`
- `src/server/cli/main.ts`
- `src/server/decisions/contract.ts`
- `src/server/http/http.ts`
- `src/server/session/hub.ts`
- `src/server/session/records-view.ts`
- `src/server/session/session-switcher.ts`
- `src/server/util/git.ts`
- `src/shared/protocol.ts`
- `src/web/App.tsx`
- `src/web/chrome/ContractChip.tsx`
- `src/web/panes/DecisionsTab.tsx`
- `src/web/panes/HistoryPanel.tsx`
- `src/web/state/state.ts`
- `src/web/styles/app.css`
- `tests/e2e/decisions.e2e.ts`
- `tests/server/cli/args.test.ts`
- `tests/server/decisions/decision-record.test.ts`
- `tests/server/session/records-view.test.ts`
- `tests/web/panes/decisions-tab.test.tsx`

_Written by Visual Companion when the build was approved against the mockup. `vc check` reads the JSON beside it._
