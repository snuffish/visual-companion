// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { install } from "../../src/runtime/index";
import { parseTokens } from "../../src/runtime/view";

const SCREEN = `
<style data-tokens>
:root {
  --accent: #2b6cb0; /* color */
  --radius: 6px; /* length */
  --font: system-ui, sans-serif; /* font */
  --gap: 12px;
  --shade: rgb(0, 0, 0);
  --evil: red} body{x:1; /* color */
}
</style>
<main id="vc-screen"><div class="options"><div class="option" data-choice="a"><h3>A</h3></div></div></main>`;

let posted: FrameMsg[];
const tokensMsgs = () => posted.filter((m): m is Extract<FrameMsg, { type: "tokens" }> => m.type === "tokens");
const root = () => document.documentElement;

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = SCREEN;
  root().className = "";
  root().removeAttribute("style");
  posted = [];
});

describe("runtime tokens, viewport and theme", () => {
  it("parses the declared tokens with their hints, guessing kinds without one and skipping smuggled blocks", () => {
    expect(parseTokens(document.querySelector("style")!.textContent!)).toEqual([
      { name: "--accent", value: "#2b6cb0", kind: "color" },
      { name: "--radius", value: "6px", kind: "length" },
      { name: "--font", value: "system-ui, sans-serif", kind: "font" },
      { name: "--gap", value: "12px", kind: "length" },
      { name: "--shade", value: "rgb(0, 0, 0)", kind: "color" },
    ]);
  });

  it("tells the pane its tokens on load, sets one live, reports it, and puts it back", () => {
    const rt = install(document, (m) => posted.push(m));
    expect(tokensMsgs().at(-1)!.tokens[0]).toEqual({ name: "--accent", kind: "color", value: "#2b6cb0", initial: "#2b6cb0" });
    rt.handle({ vc: "parent", type: "set-token", name: "--accent", value: "#22aa66" });
    expect(root().style.getPropertyValue("--accent")).toBe("#22aa66");
    expect(rt.state().tokens).toEqual({ "--accent": "#22aa66" });
    expect(tokensMsgs().at(-1)!.tokens[0]!.value).toBe("#22aa66");
    const last = posted.filter((m) => m.type === "state").at(-1) as Extract<FrameMsg, { type: "state" }>;
    expect(last.summary).toBe("1 token");
    // Setting it to the screen's own value is no change.
    rt.handle({ vc: "parent", type: "set-token", name: "--accent", value: "#2b6cb0" });
    expect(rt.state().tokens).toBeUndefined();
    rt.handle({ vc: "parent", type: "set-token", name: "--radius", value: "10px" });
    rt.handle({ vc: "parent", type: "set-token", name: "--radius", value: null });
    expect(root().style.getPropertyValue("--radius")).toBe("");
  });

  it("ignores unknown tokens and values that are not one CSS value", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "set-token", name: "--nope", value: "1px" });
    rt.handle({ vc: "parent", type: "set-token", name: "--accent", value: "red; background: url(x)" });
    rt.handle({ vc: "parent", type: "set-token", name: "--accent", value: "red}" });
    expect(rt.state().tokens).toBeUndefined();
  });

  it("records the viewport and the dark theme, which adds vc-theme-dark to the frame's html", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "view", width: 360, dark: true });
    expect(root().classList.contains("vc-theme-dark")).toBe(true);
    expect(rt.state()).toMatchObject({ viewport: 360, theme: "dark" });
    rt.handle({ vc: "parent", type: "view", width: null, dark: false });
    expect(root().classList.contains("vc-theme-dark")).toBe(false);
    expect(rt.state().viewport).toBeUndefined();
    expect(rt.state().theme).toBeUndefined();
  });

  it("lays the options out in columns with vc-columns, and leaves it out of the result", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "view", width: null, dark: false, layout: "columns" });
    expect(root().classList.contains("vc-columns")).toBe(true);
    expect(rt.state()).not.toHaveProperty("columns");
    rt.handle({ vc: "parent", type: "view", width: null, dark: false });
    expect(root().classList.contains("vc-columns")).toBe(false);
  });

  it("restores tokens (a reload, or carried to the next version)", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.apply({ tokens: { "--accent": "#ff0000", "--unknown": "1px" } });
    expect(rt.state().tokens).toEqual({ "--accent": "#ff0000" });
    rt.apply({});
    expect(rt.state().tokens).toBeUndefined();
    expect(root().style.getPropertyValue("--accent")).toBe("");
  });

  it("a screen without tokens sends none", () => {
    document.body.innerHTML = `<main id="vc-screen"><p>x</p></main>`;
    install(document, (m) => posted.push(m));
    expect(tokensMsgs()).toHaveLength(0);
  });
});
