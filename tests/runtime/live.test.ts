// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { checkAnnotation, type LiveAnnotation, type LiveMsg } from "../../src/shared/frame-protocol";
import { installLive } from "../../src/runtime/live";
import { describeElement, liveSelector, sourceHint } from "../../src/runtime/live-element";

const APP = `
<header><a id="home" href="/">Home</a></header>
<main><div class="card"><h1 data-source="src/pages/Home.tsx:12:5">Welcome</h1>
<button class="save" data-inspector-relative-path="src/Save.tsx" data-inspector-line="8" data-inspector-column="3"><span>Save</span></button>
<p class="lead">Plain</p><p class="lead">Second</p></div></main>`;

describe("live-element: what Claude gets about an element", () => {
  beforeEach(() => {
    document.body.innerHTML = APP;
  });

  it("finds the source from data-inspector, data-source on an ancestor, or React's _debugSource", () => {
    expect(sourceHint(document.querySelector(".save span")!)).toEqual({ file: "src/Save.tsx", line: 8, column: 3, via: "data-inspector" });
    expect(sourceHint(document.querySelector("h1")!)).toEqual({ file: "src/pages/Home.tsx", line: 12, column: 5, via: "data-source" });
    const p = document.querySelector(".lead")!;
    expect(sourceHint(p)).toBeNull();
    Object.assign(p, { "__reactFiber$abc": { return: { _debugSource: { fileName: "/repo/src/Lead.tsx", lineNumber: 4, columnNumber: 2 } } } });
    expect(sourceHint(p)).toEqual({ file: "/repo/src/Lead.tsx", line: 4, column: 2, via: "react" });
  });

  it("selectors start at body, and the HTML excerpt is cut at 2 KB", () => {
    const second = document.querySelectorAll(".lead")[1]!;
    expect(liveSelector(second, document.body)).toBe("body > main > div > p:nth-of-type(2)");
    expect(document.body.querySelector(liveSelector(second, document.body))).toBe(second);
    expect(liveSelector(document.querySelector("#home")!, document.body)).toBe("#home");
    second.textContent = "x".repeat(5000);
    const d = describeElement(second, document.body);
    expect(d.html.length).toBe(2049);
    expect(d.text.length).toBe(200);
    expect(Object.keys(d.styles)).toContain("color");
  });
});

describe("live runtime: modes, notes and the pane's messages", () => {
  let posted: LiveMsg[];
  const last = <T extends LiveMsg["type"]>(type: T) => posted.filter((m): m is Extract<LiveMsg, { type: T }> => m.type === type).at(-1);
  const items = (): LiveAnnotation[] => last("annotations")?.items ?? [];
  const key = (k: string, target: EventTarget = document.body) => target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const click = (el: Element, shift = false) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: shift }));

  /** The last annotations of one load: earlier tests' runtimes still listen on this document and post too. */
  const itemsOf = (load: string): LiveAnnotation[] => posted.filter((m): m is Extract<LiveMsg, { type: "annotations" }> => m.type === "annotations" && m.load === load).at(-1)?.items ?? [];
  const type = (text: string) => {
    const note = Array.from(document.querySelectorAll<HTMLTextAreaElement>(".vc-comment textarea")).at(-1)!;
    note.value = text;
    note.dispatchEvent(new Event("input", { bubbles: true }));
  };

  beforeEach(() => {
    // Earlier tests' runtimes take Escape one at a time (each prevents the default): leave every mode.
    for (let i = 0; i < 8; i++) key("Escape");
    document.body.innerHTML = APP;
    history.replaceState(null, "", "/");
    posted = [];
  });

  it("reports the page, and P picks: a click replaces, Shift-click adds or drops; the app never gets the click", () => {
    let appClicks = 0;
    document.querySelector(".save")!.addEventListener("click", () => appClicks++);
    const rt = installLive(document, (m) => posted.push(m), "load1");
    expect(last("ready")).toMatchObject({ load: "load1", url: location.href });
    key("p");
    expect(last("mode")).toEqual({ vc: "live", type: "mode", mode: "pick" });
    click(document.querySelector(".save span")!);
    click(document.querySelector("h1")!);
    expect(items().map((a) => a.kind === "pick" && a.element.text)).toEqual(["Welcome"]);
    click(document.querySelector(".save")!, true);
    expect(items().map((a) => a.id)).toEqual(["pick-1", "pick-2"]);
    expect(items()[1]).toMatchObject({ kind: "pick", element: { source: { file: "src/Save.tsx" } } });
    click(document.querySelector("h1")!, true);
    expect(items().map((a) => a.kind === "pick" && a.element.text)).toEqual(["Save"]);
    expect(appClicks).toBe(0);
    // The pane's × on this load's note, then Send's clear.
    rt.handle({ vc: "parent", type: "live-remove", id: "pick-1" });
    expect(items()).toEqual([]);
    key("Escape");
    expect(rt.mode()).toBeNull();
    // Outside the tools the app works as usual.
    click(document.querySelector(".save")!);
    expect(appClicks).toBe(1);
  });

  it("C comments on any element; keys in the app's fields and with Ctrl stay the app's", () => {
    document.body.insertAdjacentHTML("beforeend", '<input id="field">');
    const rt = installLive(document, (m) => posted.push(m), "load2");
    key("c", document.querySelector("#field")!);
    expect(rt.mode()).toBeNull();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }));
    expect(rt.mode()).toBeNull();
    key("x");
    expect(last("key")).toMatchObject({ key: "x" });
    rt.handle({ vc: "parent", type: "live-mode", mode: "comment" });
    expect(last("mode")?.mode).toBe("comment");
    click(document.querySelector("h1")!);
    const note = document.querySelector<HTMLTextAreaElement>(".vc-comment textarea")!;
    note.value = "friendlier";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    expect(items()).toMatchObject([{ kind: "comment", id: "comment-1", note: "friendlier", element: { selector: "body > main > div > h1", source: { via: "data-source" } } }]);
    rt.handle({ vc: "parent", type: "live-clear" });
    expect(items()).toEqual([]);
    expect(document.querySelector(".vc-comment")).toBeNull();
  });

  it("cuts a URL and a note over 2000 characters, so the pane keeps the page's notes", () => {
    history.replaceState(null, "", `/search?q=${"x".repeat(3000)}`);
    const rt = installLive(document, (m) => posted.push(m), "long");
    const ready = posted.filter((m): m is Extract<LiveMsg, { type: "ready" }> => m.type === "ready" && m.load === "long").at(-1)!;
    expect(ready.url.length).toBe(2000);
    rt.handle({ vc: "parent", type: "live-mode", mode: "comment" });
    click(document.querySelector("h1")!);
    type("y".repeat(2500));
    const [c] = itemsOf("long");
    expect(c).toMatchObject({ kind: "comment", url: ready.url });
    expect(c!.note.length).toBe(2000);
    // The pane's own check takes it.
    expect(checkAnnotation(c)).not.toBeNull();
    rt.handle({ vc: "parent", type: "live-clear" });
  });

  it("a route change keeps earlier notes with the URL and element they were made on", () => {
    history.replaceState(null, "", "/a");
    const rt = installLive(document, (m) => posted.push(m), "spa");
    rt.handle({ vc: "parent", type: "live-mode", mode: "comment" });
    click(document.querySelector("h1")!);
    type("on a");
    rt.handle({ vc: "parent", type: "live-mode", mode: "pick" });
    click(document.querySelector(".save")!);
    // The app moves to /b and renders another page in place of the first.
    history.pushState(null, "", "/b");
    document.querySelector("main")!.innerHTML = "<section><h2>Other page</h2></section>";
    rt.handle({ vc: "parent", type: "live-mode", mode: "comment" });
    click(document.querySelector("h2")!);
    type("on b");
    const at = (path: string) => `${location.origin}${path}`;
    const got = itemsOf("spa");
    expect(got.map((a) => [a.id, a.url, a.note])).toEqual([
      ["comment-1", at("/a"), "on a"],
      ["comment-2", at("/b"), "on b"],
      ["pick-1", at("/a"), ""],
    ]);
    // The element as it was on /a, though the app has taken it out.
    expect(got[0]).toMatchObject({ element: { selector: "body > main > div > h1", text: "Welcome", source: { file: "src/pages/Home.tsx" } } });
    expect(got[2]).toMatchObject({ element: { text: "Save", source: { file: "src/Save.tsx" } } });
    // The pane's × on the first leaves the second with its own URL.
    rt.handle({ vc: "parent", type: "live-remove", id: "comment-1" });
    expect(itemsOf("spa").map((a) => [a.id, a.url, a.note])).toEqual([
      ["comment-1", at("/b"), "on b"],
      ["pick-1", at("/a"), ""],
    ]);
    rt.handle({ vc: "parent", type: "live-clear" });
  });

  it("Dark sets color-scheme, the dark class and data-theme, and takes them off again", () => {
    const rt = installLive(document, (m) => posted.push(m), "load3");
    rt.handle({ vc: "parent", type: "view", width: null, dark: true });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("color-scheme")).toBe("dark");
    rt.handle({ vc: "parent", type: "view", width: null, dark: false });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });
});
