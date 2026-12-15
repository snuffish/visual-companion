@AGENTS.md

- Typecheck with `npm run typecheck`, which covers both the server and web configs.
- Run `npm run build` before `npm run test:e2e`.
- `tests/e2e` typechecks without the DOM lib: pass `page.evaluate` a string script, not a function that names `document`.
- Regenerate `docs/images` with `npm run docs:screenshots`.
- Run `npm run build` once before `vc --dev`; server changes still need a vc restart.
- Before changing how `src/web` looks (colours, type, spacing, a new element in a bar or pane), read `DESIGN.md`: role tokens only, no new sizes or radii, the phone and touch rules.
- Every button with a keyboard shortcut shows it with `<Kbd>` (`src/web/chrome/Hotkeys.tsx`) as the button's last child (first for a button that points right, like ›). Pass the `appHotkeys` entry so a rebinding shows, or the view's own key. Never put the key in the label text, like "Draw (D)". The one exception is a coarse pointer, where key hints are hidden (`:root[data-pointer="coarse"]` in `app.css`).
- After a visible UI change (CSS, a new element in a button or bar), screenshot the affected part in headless Chrome with playwright-core against `dist/web` (as `scripts/screenshots.ts` does) and look at it before reporting. Unit tests do not catch wrapping, spacing or inherited text styles.
- A hotkey asked for in a view is registered only in that view's scope, not in `appHotkeys`, unless a global one is asked for.
