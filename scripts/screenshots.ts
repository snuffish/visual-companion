/**
 * Regenerates the images in docs/images: runs the real server and web client on canned data
 * (no Claude session, no token) and captures each state in headless Chrome.
 *
 *   npm run build && npm run docs:screenshots
 *
 * Set CHROME to the browser binary when it is not /usr/bin/google-chrome-stable.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Page } from "playwright-core";
import { newSecret } from "../src/server/http/auth.js";
import { AppServer } from "../src/server/http/http.js";
import { Hub } from "../src/server/session/hub.js";
import { SessionFiles } from "../src/server/session/session-files.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "docs", "images");
mkdirSync(out, { recursive: true });

const HEADERS = `
<div class="recommend"><b>My recommendation: B.</b> The split header keeps the save action in reach on long forms and matches the existing toolbar. It costs one extra row on small screens.</div>
<div class="options">
  <div class="option" data-choice="a"><div class="letter">A</div><div class="content"><h3>Plain title</h3><p>Title and breadcrumb only. Actions live at the bottom of the form.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px"><small style="color:#888">Settings / Account</small><div style="font-size:18px;font-weight:600">Account</div></div></div></div>
  <div class="option" data-choice="b"><div class="letter">B</div><div class="content"><h3>Split header <span class="recommended">Recommended</span></h3><p>Title on the left, Save and Cancel on the right, sticky while scrolling.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px;display:flex;justify-content:space-between;align-items:center"><div style="font-size:18px;font-weight:600">Account</div><div><span style="border:1px solid #999;padding:4px 10px;border-radius:4px;margin-right:6px">Cancel</span><span style="background:#2b6cb0;color:#fff;padding:4px 10px;border-radius:4px">Save</span></div></div></div></div>
  <div class="option" data-choice="c"><div class="letter">C</div><div class="content"><h3>Tabbed header</h3><p>Title above a tab row for Profile, Security and Billing.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px"><div style="font-size:18px;font-weight:600">Account</div><div style="margin-top:8px;display:flex;gap:16px;font-size:13px"><b style="border-bottom:2px solid #2b6cb0">Profile</b><span>Security</span><span>Billing</span></div></div></div></div>
</div>
<div class="section"><div class="label">Header height</div><input type="range" name="header_height" min="48" max="96" value="64" data-unit="px"></div>
<div class="section"><div class="label">Anything else?</div><textarea name="notes" placeholder="Optional note for Claude"></textarea></div>`;

const RANK = `
<h2>Which widgets matter most on the dashboard?</h2>
<p class="subtitle">Drag to reorder. The mockup on the right follows the order.</p>
<div class="split">
  <ol data-rank="widgets"><li>Open tickets</li><li>Approvals</li><li>Recent activity</li><li>Team load</li></ol>
  <div class="mockup"><div class="mockup-header">Dashboard</div><div class="mockup-body" style="display:flex;flex-direction:column;gap:8px;background:#f5f7fa;color:#222">
    <div class="wf-w" style="order:var(--rank-widgets-Open_tickets);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Open tickets</div>
    <div class="wf-w" style="order:var(--rank-widgets-Approvals);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Approvals</div>
    <div class="wf-w" style="order:var(--rank-widgets-Recent_activity);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Recent activity</div>
    <div class="wf-w" style="order:var(--rank-widgets-Team_load);background:#fff;border:1px solid #ccd;padding:10px;border-radius:6px">Team load</div>
  </div></div>
</div>`;

/** The same header screen a round later: B kept, a sticky bar added, the slider moved to the right. */
const HEADERS_V2 = `
<div class="recommend"><b>Version 2 of B.</b> Save and Cancel now sit in a sticky bar, with a shadow once you scroll.</div>
<div class="options">
  <div class="option" data-choice="b"><div class="letter">B</div><div class="content"><h3>Split header, sticky <span class="recommended">Recommended</span></h3><p>Title on the left, actions on the right, a shadow under the bar while scrolling.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:12px;border-radius:6px;display:flex;justify-content:space-between;align-items:center;box-shadow:0 4px 10px rgba(0,0,0,.25)"><div style="font-size:18px;font-weight:600">Account</div><div><span style="border:1px solid #999;padding:4px 10px;border-radius:4px;margin-right:6px">Cancel</span><span style="background:#2f855a;color:#fff;padding:4px 10px;border-radius:4px">Save changes</span></div></div></div></div>
  <div class="option" data-choice="b2"><div class="letter">B2</div><div class="content"><h3>Split header, compact</h3><p>The same bar at 48px, with the breadcrumb folded into the title.</p>
    <div class="wf-head" style="background:#fff;color:#222;border:1px solid #ccc;padding:6px 12px;border-radius:6px;display:flex;justify-content:space-between;align-items:center"><div style="font-size:15px;font-weight:600">Settings › Account</div><div><span style="background:#2f855a;color:#fff;padding:3px 8px;border-radius:4px">Save</span></div></div></div></div>
</div>
<div class="section"><div class="label">Header height</div><input type="range" name="header_height" min="48" max="96" value="64" data-unit="px"></div>
<div class="section"><div class="label">Anything else?</div><textarea name="notes" placeholder="Optional note for Claude"></textarea></div>`;

/** Three page layouts whose header and body are marked as parts, so the user can mix them. */
const part = (name: string, style: string, body: string) => `<div data-part="${name}" style="${style}">${body}</div>`;
const layout = (letter: string, title: string, desc: string, head: string, body: string, rec = false) => `
  <div class="option" data-choice="${letter.toLowerCase()}"><div class="letter">${letter}</div><div class="content"><h3>${title}${rec ? ' <span class="recommended">Recommended</span>' : ""}</h3><p>${desc}</p>
    <div style="border:1px solid #ccc;border-radius:6px;background:#fff;color:#222">${head}${body}</div></div></div>`;
const MIX = `
<div class="recommend"><b>My recommendation: B.</b> Two columns keep the form short on desktop. Hover a header or body to take it from another option.</div>
<div class="options">
${layout("A", "Single column", "Everything in one column, plain title.", part("header", "padding:10px 12px;border-bottom:1px solid #ddd;font-weight:600", "Account"), part("body", "padding:12px;font-size:13px", "Name · Email · Password · Notifications"))}
${layout("B", "Two columns", "Profile left, security right, sticky save bar.", part("header", "padding:10px 12px;background:#2b6cb0;color:#fff;font-weight:600;display:flex;justify-content:space-between", "Account <span style=\"background:#fff;color:#2b6cb0;padding:0 8px;border-radius:4px\">Save</span>"), part("body", "padding:12px;font-size:13px;display:grid;grid-template-columns:1fr 1fr;gap:8px", "<span>Name · Email</span><span>Password · 2FA</span>"), true)}
${layout("C", "Tabbed", "Tabs for Profile, Security and Billing.", part("header", "padding:10px 12px;border-bottom:1px solid #ddd", "<b>Account</b><div style=\"display:flex;gap:14px;font-size:12px;margin-top:6px\"><b style=\"border-bottom:2px solid #2b6cb0\">Profile</b><span>Security</span><span>Billing</span></div>"), part("body", "padding:12px;font-size:13px", "Name · Email"))}
</div>`;

/** Shows the first header screen and sends it with a pick, a slider value and a comment, as the user would. */
async function sendFirstRound(hub: Hub): Promise<void> {
  const shown = hub.screens.show("headers.html", HEADERS);
  const id = hub.screens.current()!.id;
  hub.screens.submit(id, {
    choices: ["b"],
    fields: { notes: "" },
    ranks: {},
    sliders: { header_height: 72 },
    comments: [{ selector: '[data-choice="b"] h3', note: "Make Save stand out more than Cancel" }],
    message: "B, but keep the bar visible while scrolling",
  });
  await shown;
}

const preview = (side: "left" | "right") => {
  const rail = `<div style="width:40px;background:#3b4252;color:#fff;padding:6px;box-sizing:border-box">&#9632;<br>&#9632;<br>&#9632;</div>`;
  const main = `<div style="flex:1;padding:8px;background:#eceff4;color:#222">Main content</div>`;
  return `<div style="display:flex;height:140px;border:1px solid #888;font-family:sans-serif;font-size:12px">${side === "left" ? rail + main : main + rail}</div>`;
};

const QUESTION = {
  questions: [
    {
      question: "Which side should the navigation rail sit on?",
      header: "Layout",
      multiSelect: false,
      options: [
        { label: "Rail left", description: "Vertical navigation rail on the left side of the screen.", preview: preview("left") },
        { label: "Rail right", description: "Vertical navigation rail on the right side of the screen.", preview: preview("right") },
      ],
    },
  ],
};

type Stage = {
  name: string;
  setup: (hub: Hub) => void | Promise<void>;
  after?: (page: Page, files: SessionFiles) => Promise<void>;
  clip?: { x: number; y: number; width: number; height: number };
};

const intro = (hub: Hub, brief: string, reply: string, tools: string[] = []) => {
  hub.setAuth("subscription");
  hub.setContext({ sessionId: "00000000-0000-4000-8000-000000000000" });
  hub.attachAgent({ sessionId: null, send: () => {}, interrupt: async () => {}, close: () => {} });
  hub.submit(brief);
  hub.setBusy(false);
  const at = Date.now();
  const chunk = (c: Record<string, unknown>) => hub.onAgentChunk({ ...c, timestamp: at } as never);
  chunk({ type: "RUN_STARTED", runId: "shot", threadId: hub.threadId });
  tools.forEach((t, i) => {
    const [name = "Read", ...rest] = t.split(" ");
    const input = { file_path: rest.join(" ") };
    chunk({ type: "TOOL_CALL_START", toolCallId: `t${i}`, toolCallName: name });
    chunk({ type: "TOOL_CALL_END", toolCallId: `t${i}`, toolCallName: name, input });
    chunk({ type: "TOOL_CALL_RESULT", toolCallId: `t${i}`, messageId: `r${i}`, content: "" });
  });
  chunk({ type: "TEXT_MESSAGE_START", messageId: "reply", role: "assistant" });
  chunk({ type: "TEXT_MESSAGE_CONTENT", messageId: "reply", delta: reply });
  chunk({ type: "TEXT_MESSAGE_END", messageId: "reply" });
  chunk({ type: "RUN_FINISHED", runId: "shot", threadId: hub.threadId, finishReason: "stop" });
};

const signal = () => new AbortController().signal;

const STAGES: Stage[] = [
  {
    name: "screen",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "On screen: three header styles for the account page, with my pick marked. Drag the slider to try heights.", [
        "Read web/src/settings/AccountPage.tsx",
        "Read web/src/components/Toolbar.tsx",
      ]);
      void hub.screens.show("headers.html", HEADERS);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="b"]').click();
      await frame.locator('input[name="header_height"]').fill("72");
    },
  },
  {
    name: "carry",
    setup: async (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Version 2 is on screen: B with a sticky bar, and a compact variant. Your pick and comment from the first round are carried over.");
      await sendFirstRound(hub);
      void hub.screens.show("headers-v2.html", HEADERS_V2);
      hub.contracts.save({
        screen: "profile.html",
        version: 1,
        state: "approved",
        reminded: false,
        file: "contract-profile-1.html",
        rows: [{ id: "r0", region: "Header", label: "Profile", look: "dark, text", content: "Profile", lines: 1, replaces: "", agreed: true, note: "" }],
        updatedAt: Date.now(),
      });
    },
  },
  {
    name: "compare",
    setup: async (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Version 2 is on screen. Use Compare to see what changed since the first round.");
      await sendFirstRound(hub);
      void hub.screens.show("headers-v2.html", HEADERS_V2);
    },
    after: async (page) => {
      await page.getByRole("button", { name: "⇆ Compare" }).click();
      await page.getByRole("button", { name: "Swipe" }).click();
      await page.getByLabel("Where the swipe line sits").fill("45");
      await page.waitForTimeout(600);
    },
  },
  {
    name: "mix",
    setup: (hub) => {
      intro(hub, "Lay out the account settings page", "Three layouts on screen. Each header and body can be taken from another option.");
      void hub.screens.show("account-layout.html", MIX);
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      await frame.locator('[data-choice="b"] h3').click();
      const tabs = frame.locator('[data-choice="c"] [data-part="header"]');
      await tabs.hover();
      await tabs.locator(".vc-part-use").click();
      await frame.locator('[data-choice="a"] [data-part="body"]').hover();
    },
  },
  {
    name: "draw",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "On screen: three header styles. Drag a box over anything that feels off.");
      void hub.screens.show("headers.html", HEADERS);
    },
    after: async (page) => {
      await page.getByRole("button", { name: "▭ Draw (D)" }).click();
      const frame = page.frameLocator("iframe").first();
      const tabs = (await frame.locator('[data-choice="c"] .wf-head').boundingBox())!;
      await page.mouse.move(tabs.x - 8, tabs.y - 8);
      await page.mouse.down();
      await page.mouse.move(tabs.x + tabs.width * 0.45, tabs.y + tabs.height + 8, { steps: 6 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").fill("Tabs feel cramped next to the title");
      // A pen mark: a loop around option A's header and an arrow from it to option B's.
      await page.getByRole("radio", { name: "〰 Pen (W)" }).click();
      const headA = (await frame.locator('[data-choice="a"] .wf-head').boundingBox())!;
      const headB = (await frame.locator('[data-choice="b"] .wf-head').boundingBox())!;
      const [cx, cy, rx, ry] = [headA.x + headA.width / 2, headA.y + headA.height / 2, headA.width / 2 + 10, headA.height / 2 + 10];
      await page.mouse.move(cx + rx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 36; i++) await page.mouse.move(cx + rx * Math.cos((i * Math.PI) / 18), cy + ry * Math.sin((i * Math.PI) / 18));
      await page.mouse.up();
      await page.getByRole("radio", { name: "↗ Arrow (A)" }).click();
      await page.mouse.move(cx + rx * 0.6, cy + ry + 6);
      await page.mouse.down();
      await page.mouse.move(headB.x + headB.width * 0.3, headB.y + headB.height + 10, { steps: 6 });
      await page.mouse.up();
      await frame.locator(".vc-box-note textarea").nth(1).fill("Use this header's spacing on B");
    },
  },
  {
    name: "score",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Three header styles. Score each one if a single pick doesn't say enough.");
      void hub.screens.show("headers-scored.html", HEADERS.replace('<div class="options">', '<div class="options" data-criteria="Effort, Clarity, Fit">'));
    },
    after: async (page) => {
      const frame = page.frameLocator("iframe").first();
      const rate = async (choice: string, criterion: string, n: number) =>
        frame.getByRole("radiogroup", { name: `${criterion} for ${choice}` }).getByRole("radio", { name: String(n) }).click();
      for (const [c, e, cl, fit] of [["a", 5, 3, 2], ["b", 3, 5, 5], ["c", 2, 4, 3]] as const) {
        await rate(c, "Effort", e);
        await rate(c, "Clarity", cl);
        await rate(c, "Fit", fit);
      }
      await page.getByLabel("Your answer").selectOption("delegate");
      await page.getByLabel("Message for the whole screen").fill("Ask the design lead: B vs C depends on the tab roadmap");
    },
  },
  {
    name: "export",
    setup: (hub) => {
      intro(hub, "Show me 3 header styles for the account settings page", "Three header styles. Score each one if a single pick doesn't say enough.");
      void hub.screens.show("headers.html", HEADERS.replace('<div class="options">', '<div class="options" data-criteria="Effort, Clarity, Fit">'));
    },
    after: async (page, files) => {
      const frame = page.frameLocator("iframe").first();
      const rate = async (choice: string, criterion: string, n: number) =>
        frame.getByRole("radiogroup", { name: `${criterion} for ${choice}` }).getByRole("radio", { name: String(n) }).click();
      for (const [c, e, cl, fit] of [["a", 5, 3, 2], ["b", 3, 5, 5], ["c", 2, 4, 3]] as const) {
        await rate(c, "Effort", e);
        await rate(c, "Clarity", cl);
        await rate(c, "Fit", fit);
      }
      await frame.locator('[data-choice="b"] h3').click();
      await page.getByLabel("Message for the whole screen").fill("B: the underline reads clearly and leaves room for more tabs");
      await page.getByRole("button", { name: "Send to Claude" }).click();
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: "⇩ Export" }).click();
      await page.locator('button[title*="export.html"]').waitFor({ state: "attached" });
      await page.goto(pathToFileURL(join(files.dir, "export.html")).href);
      await page.waitForTimeout(600);
    },
  },
  {
    name: "rank",
    setup: (hub) => {
      intro(hub, "Help me order the dashboard widgets", "On screen: the four widgets as a ranked list next to a live mockup.");
      void hub.screens.show("widgets.html", RANK);
    },
  },
  {
    name: "question",
    setup: (hub) => {
      intro(hub, "Where should the navigation go?", "Two layouts to pick from; each option has a preview.");
      void hub.cards.canUseTool("AskUserQuestion", QUESTION, { signal: signal(), toolUseID: "q1" } as never);
    },
  },
  {
    name: "approval",
    clip: { x: 0, y: 40, width: 380, height: 270 },
    setup: (hub) => {
      intro(hub, "Add a test for the header and run it", "Test added. Running it now.", ["Write tests/web/header.test.tsx"]);
      hub.setBusy(true);
      void hub.cards.canUseTool(
        "Bash",
        { command: "npm test -- tests/web/header.test.tsx", description: "Run the new header test" },
        {
          signal: signal(),
          toolUseID: "b1",
          suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }], behavior: "allow", destination: "localSettings" }],
        } as never,
      );
    },
  },
];

async function main(): Promise<void> {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? process.env.VC_CHROME ?? "/usr/bin/google-chrome-stable" });
  const scratch = mkdtempSync(join(tmpdir(), "vc-shots-"));
  try {
    // ONLY=mix,draw shoots just those stages.
    for (const stage of STAGES.filter((s) => !process.env.ONLY || process.env.ONLY.split(",").includes(s.name))) {
      const files = new SessionFiles(scratch, stage.name);
      let server: AppServer | null = null;
      const hub = new Hub({ files, context: { cwd: "~/projects/shop-web", forkOf: null, sessionId: null }, screenUrl: (id) => server!.screenUrl(id) });
      server = new AppServer({ hub, screenCap: newSecret(), webDist: join(root, "dist", "web"), runtimeDist: join(root, "dist", "runtime"), contentDir: files.content });
      hub.configure({ frameCss: () => server!.frameCss() });
      await server.listen(0);
      await stage.setup(hub);
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      await page.goto(server.url);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(800);
      if (stage.after) {
        await stage.after(page, files);
        await page.waitForTimeout(400);
      }
      const path = join(out, `${stage.name}.png`);
      await page.screenshot({ path, clip: stage.clip });
      process.stdout.write(`wrote ${path}\n`);
      await page.close();
      hub.stop();
      await server.close();
    }
  } finally {
    await browser.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    process.stderr.write(String(e?.stack ?? e) + "\n");
    process.exit(1);
  },
);
