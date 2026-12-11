/**
 * The screen-navigation session shared by the chrome fixture (`?state=screen-nav`) and the docs shots:
 * nine screens in five topics, header-styles with three versions, mixed outcomes, the last screen waiting.
 */
import type { Hub } from "../src/server/session/hub.js";

type Shot = { file: string; title: string; pick?: string; comments?: number };

const SHOTS: Shot[] = [
  { file: "header-styles.html", title: "Header styles", pick: "B" },
  { file: "nav-layout.html", title: "Navigation layout", pick: "A" },
  { file: "header-styles-v2.html", title: "Header styles", pick: "A" },
  { file: "empty-state.html", title: "Empty state", pick: "A", comments: 2 },
  { file: "nav-layout-v2.html", title: "Navigation layout", pick: "B" },
  { file: "settings-form.html", title: "Settings form", pick: "A" },
  { file: "settings-form-v2.html", title: "Settings form", pick: "A" },
  { file: "color-tokens.html", title: "Color tokens" },
  { file: "header-styles-v3.html", title: "Header styles" },
];

const page = (title: string) => `<div class="section">
<h2>${title}</h2>
<p class="subtitle">Pick the one that reads better in a narrow rail.</p>
<div class="options">
  <div class="option" data-choice="A"><div class="letter">A</div><div class="content"><h3>Ruled</h3><p>A hairline between rows, a mono label.</p></div></div>
  <div class="option" data-choice="B"><div class="letter">B</div><div class="content"><h3>Carded</h3><p>Each row on a raised card.</p></div></div>
</div></div>`;

/** Shows the nine screens in order; every one but the last is sent with its pick and comments. */
export async function screenNavSession(hub: Hub): Promise<void> {
  const last = SHOTS.length - 1;
  for (const [i, shot] of SHOTS.entries()) {
    const shown = hub.screens.show(shot.file, page(shot.title));
    if (i === last) return void shown;
    const comments = Array.from({ length: shot.comments ?? 0 }, (_, n) => ({ selector: "h3", note: `Note ${n + 1}` }));
    hub.screens.submit(hub.screens.current()!.id, { choices: shot.pick ? [shot.pick] : [], fields: {}, ranks: {}, sliders: {}, comments, message: "" });
    await shown;
  }
}
