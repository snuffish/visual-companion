/**
 * The app chrome with canned data, for comparing the built chrome against its mockups (vc › Compare).
 *
 * vc's compare refuses vc's own ports, so this serves `dist/web` from an AppServer of its own, one per
 * state, and prints each state's URL. Run `npm run build` first.
 *
 *   npx tsx scripts/chrome-fixture.ts            # any free ports
 *   FIXTURE_PORT=4800 npx tsx scripts/chrome-fixture.ts   # 4800, 4801, … one per state
 *
 * States (the `?state=` in each printed URL names it; the app ignores it):
 * - desktop: a long chat with code and a folded tool run, a contract, usage, screen 07 / 07 waiting.
 * - phone:   the same data, for a 375px viewport (open it with `&pointer=coarse`).
 * - working:  the chat with Claude working (no screen or card waits, so the live row shows).
 * - question: the chat with a question stub, its question open beside it.
 * - app-shell: two topics (transcript v1 to v6 sent with pick A, then chrome-desktop waiting), a contract at ✓2 ○3,
 *   the chat drawer closed behind the waiting screen: the state of `redesign-app-shell-directions-v3.html`.
 * - screen-nav: nine screens in five topics (`scripts/screen-nav-data.ts`), the last waiting; phone with `&pointer=coarse`.
 * Rows a cold load can't show (open popovers and menus, hover and active states) are judged on headless shots.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { newSecret } from "../src/server/http/auth.js";
import { AppServer } from "../src/server/http/http.js";
import { Hub } from "../src/server/session/hub.js";
import { SessionFiles } from "../src/server/session/session-files.js";
import { screenNavSession } from "./screen-nav-data.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const SCREEN = (n: number) => `<div class="section">
<h2>Transcript styles · round ${n}</h2>
<p class="subtitle">Pick the transcript style that reads better in a narrow rail.</p>
<div class="options">
  <div class="option" data-choice="a"><div class="letter">A</div><div class="content"><h3>Ruled transcript</h3><p>A hairline between turns, a mono who line.</p></div></div>
  <div class="option" data-choice="b"><div class="letter">B</div><div class="content"><h3>Bubbles</h3><p>Today's rounded bubbles.</p></div></div>
</div></div>`;

const QUESTION = {
  questions: [
    {
      question: "Which transcript style reads better?",
      header: "Transcript",
      multiSelect: false,
      options: [
        { label: "Ruled", description: "A hairline between turns." },
        { label: "Bubbles", description: "Rounded bubbles, as today." },
      ],
    },
  ],
};

type Chunk = Record<string, unknown>;

/** One user message and Claude's reply, with `tools` run before the reply. */
function turn(hub: Hub, id: string, brief: string, reply: string, tools: string[] = []): void {
  hub.submit(brief);
  hub.setBusy(false);
  const at = Date.now();
  const chunk = (c: Chunk) => hub.onAgentChunk({ ...c, timestamp: at } as never);
  chunk({ type: "RUN_STARTED", runId: id, threadId: hub.threadId });
  tools.forEach((t, i) => {
    const [name = "Read", ...rest] = t.split(" ");
    const input = name === "Bash" ? { command: rest.join(" ") } : { file_path: rest.join(" ") };
    chunk({ type: "TOOL_CALL_START", toolCallId: `${id}t${i}`, toolCallName: name });
    chunk({ type: "TOOL_CALL_END", toolCallId: `${id}t${i}`, toolCallName: name, input });
    chunk({ type: "TOOL_CALL_RESULT", toolCallId: `${id}t${i}`, messageId: `${id}r${i}`, content: "" });
  });
  chunk({ type: "TEXT_MESSAGE_START", messageId: `${id}m`, role: "assistant" });
  chunk({ type: "TEXT_MESSAGE_CONTENT", messageId: `${id}m`, delta: reply });
  chunk({ type: "TEXT_MESSAGE_END", messageId: `${id}m` });
  chunk({ type: "RUN_FINISHED", runId: id, threadId: hub.threadId, finishReason: "stop" });
}

function chat(hub: Hub): void {
  hub.setAuth("subscription");
  hub.setContext({ sessionId: "00000000-0000-4000-8000-000000000000" });
  hub.attachAgent({ sessionId: null, send: () => {}, interrupt: async () => {}, close: () => {} });
  turn(hub, "a", "Mock it in vc", "Drawing the chrome from `app.css` with the spec's tokens. The bar keeps its order:\n\n```\ntitle · context · badge · contract\nspacer · session · usage · alerts\n```", [
    "Read src/web/styles/app.css",
    "Read src/web/chrome/TopBar.tsx",
    "Read src/web/panes/ScreenPane.tsx",
    "Read src/web/chat/ChatItem.tsx",
    "Bash npm run build",
    "Bash npm run docs:screenshots",
  ]);
  turn(hub, "b", "Make the transcript quieter", "The turns lose their bubbles: each one is a block with a **who** line and a hairline under it.");
  hub.updateUsage({ fields: { model: "Claude Opus 5.5", context: { tokens: 76_000, max: 200_000, percent: 38 }, costUsd: 1.84, turns: 14, lastTurnMs: 8200 } });
  hub.updateUsage({ rateLimit: { window: "five_hour", utilization: 22, resetsAt: null, status: "allowed" } });
  hub.contracts.save({
    screen: "chrome-desktop-v2.html",
    version: 1,
    state: "agreed",
    reminded: false,
    file: "contract-chrome-desktop-v2-1.html",
    rows: [{ id: "r0", region: "Top bar", label: "bar", look: "dark", content: "title", lines: 1, replaces: "", agreed: true, note: "" }],
    updatedAt: Date.now(),
  });
}

/** Six screens sent, the seventh waiting: the pane shows 07 / 07. */
async function screens(hub: Hub): Promise<void> {
  for (let n = 1; n <= 6; n++) {
    const shown = hub.screens.show(`transcript-v${n}.html`, SCREEN(n));
    hub.screens.submit(hub.screens.current()!.id, { choices: ["a"], fields: {}, ranks: {}, sliders: {}, comments: [], message: "" });
    await shown;
  }
  void hub.screens.show("chrome-desktop.html", SCREEN(7));
}

/** The contract of the app-shell redesign, part way: two rows agreed, three still open. */
function appShellContract(hub: Hub): void {
  const row = (id: string, agreed: boolean) => ({ id, region: "App shell", label: id, look: "dark", content: id, lines: 1, replaces: "", agreed, note: "" });
  hub.contracts.save({
    screen: "chrome-desktop-v2.html",
    version: 1,
    state: "proposed",
    reminded: false,
    file: "contract-chrome-desktop-v2-1.html",
    rows: [row("strip-chat", true), row("strip-status", true), row("drawer-header", false), row("tb-title", false), row("inspector", false)],
    updatedAt: Date.now(),
  } as never);
}

const STATES: Record<string, (hub: Hub) => void | Promise<void>> = {
  "app-shell": async (hub) => {
    chat(hub);
    appShellContract(hub);
    await screens(hub);
  },
  desktop: async (hub) => {
    chat(hub);
    await screens(hub);
  },
  phone: async (hub) => {
    chat(hub);
    await screens(hub);
  },
  "screen-nav": async (hub) => {
    chat(hub);
    await screenNavSession(hub);
  },
  // The live row shows only while no card waits, so the stub and the live row are two states.
  working: (hub) => {
    chat(hub);
    hub.setBusy(true);
  },
  question: (hub) => {
    chat(hub);
    void hub.cards.canUseTool("AskUserQuestion", QUESTION, { signal: new AbortController().signal, toolUseID: "q1" } as never);
  },
};

async function main(): Promise<void> {
  const scratch = mkdtempSync(join(tmpdir(), "vc-chrome-fixture-"));
  const base = Number(process.env.FIXTURE_PORT ?? 0);
  const servers: { hub: Hub; server: AppServer }[] = [];
  let i = 0;
  for (const [name, setup] of Object.entries(STATES)) {
    const files = new SessionFiles(scratch, name);
    let server: AppServer | null = null;
    const hub = new Hub({ files, context: { cwd: "~/Projects/visual-companion", forkOf: null, sessionId: null }, screenUrl: (id) => server!.screenUrl(id), frameCss: () => server!.frameCss() });
    server = new AppServer({ hub, screenCap: newSecret(), webDist: join(root, "dist", "web"), runtimeDist: join(root, "dist", "runtime") });
    await server.listen(base ? base + i : 0);
    await setup(hub);
    servers.push({ hub, server });
    process.stdout.write(`${name}\t${server.url}?state=${name}\n`);
    i++;
  }
  process.stdout.write("ready\n");
  const stop = async () => {
    for (const { hub, server } of servers) {
      hub.stop();
      await server.close();
    }
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

main().catch((e) => {
  process.stderr.write(String(e?.stack ?? e) + "\n");
  process.exit(1);
});
