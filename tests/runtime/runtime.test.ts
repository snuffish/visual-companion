// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { CAPS } from "../../src/shared/protocol";
import { install, selectorFor, summarize } from "../../src/runtime/index";

const SCREEN = `
<main id="vc-screen">
  <div class="options">
    <div class="option" data-choice="a"><h3>A</h3></div>
    <div class="option" data-choice="b"><h3>B</h3></div>
  </div>
  <div class="cards" data-multiselect>
    <div class="card" data-choice="x">X</div>
    <div class="card" data-choice="y">Y</div>
  </div>
  <form>
    <input name="title" value="Team overview">
    <input type="checkbox" role="switch" name="empty" checked>
    <label><input type="radio" name="size" value="s"> S</label>
    <label><input type="radio" name="size" value="m" checked> M</label>
    <select name="theme"><option>light</option><option selected>dark</option></select>
  </form>
  <ol data-rank="widgets"><li>Open tickets</li><li>Activity</li><li>Team load</li></ol>
  <label>Spacing <input type="range" name="spacing" min="0" max="24" value="8" data-unit="px"></label>
  <div class="mockup"><div id="hdr">Header</div><section><p>one</p><p>two</p></section></div>
</main>`;

let posted: FrameMsg[];
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
const $ = (s: string) => document.querySelector(s)!;

beforeEach(() => {
  document.documentElement.removeAttribute("style");
  document.body.className = "";
  document.body.innerHTML = SCREEN;
  posted = [];
});

describe("src/runtime: result shape", () => {
  it("choices: single select replaces, multiselect toggles", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="a"]'));
    click($('[data-choice="b"]'));
    click($('[data-choice="x"]'));
    click($('[data-choice="y"]'));
    click($('[data-choice="x"]'));
    expect(rt.state().choices).toEqual(["b", "y"]);
    expect(posted.filter((m) => m.type === "event").map((m) => (m as unknown as { event: { choice: string } }).event.choice)).toEqual(["a", "b", "x", "y", "x"]);
  });

  it("fields: text, switch, radio, select; sliders: number with live value", () => {
    const rt = install(document, (m) => posted.push(m));
    const s = rt.state();
    expect(s.fields).toEqual({ title: "Team overview", empty: "true", size: "m", theme: "dark" });
    expect(s.sliders).toEqual({ spacing: 8 });
    expect($(".vc-slider-value").textContent).toBe("8 px");
    const range = $('input[name="spacing"]') as HTMLInputElement;
    range.value = "12";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    expect($(".vc-slider-value").textContent).toBe("12 px");
    expect(rt.state().sliders.spacing).toBe(12);
  });

  it("live CSS variables: sliders set --<name> and --<name>-n, ranks set --rank-<list>-<item> (Phase 5 feedback)", () => {
    const rt = install(document, (m) => posted.push(m));
    const v = (n: string) => document.documentElement.style.getPropertyValue(n);
    expect(v("--spacing")).toBe("8px");
    expect(v("--spacing-n")).toBe("8");
    const range = $('input[name="spacing"]') as HTMLInputElement;
    range.value = "16";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    expect(v("--spacing")).toBe("16px");
    expect([v("--rank-widgets-Open_tickets"), v("--rank-widgets-Activity"), v("--rank-widgets-Team_load")]).toEqual(["1", "2", "3"]);
    document.querySelectorAll("[data-rank] > li")[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
    expect(rt.state().ranks.widgets).toEqual(["Open tickets", "Team load", "Activity"]);
    expect([v("--rank-widgets-Team_load"), v("--rank-widgets-Activity")]).toEqual(["2", "3"]);
  });

  it("ranks: handles and numbers added; Alt+Arrow reorders", () => {
    const rt = install(document, (m) => posted.push(m));
    expect($('[data-rank] > li').textContent).toBe("⋮⋮1Open tickets");
    expect(rt.state().ranks).toEqual({ widgets: ["Open tickets", "Activity", "Team load"] });
    const second = document.querySelectorAll("[data-rank] > li")[1]!;
    second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
    expect(rt.state().ranks.widgets).toEqual(["Activity", "Open tickets", "Team load"]);
    const first = document.querySelectorAll("[data-rank] > li")[0]!;
    first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
    expect(rt.state().ranks.widgets).toEqual(["Open tickets", "Activity", "Team load"]);
    const last = posted.filter((m) => m.type === "state").at(-1) as { summary: string };
    expect(last.summary).toContain("Rank set");
  });

  it("comments: mode on, click drops a numbered pin and an editable note with a stable selector", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    click($("#hdr"));
    click($("section > p:nth-of-type(2)"));
    const notes = document.querySelectorAll<HTMLTextAreaElement>(".vc-comment textarea");
    notes[0]!.value = "one line, not two";
    notes[0]!.dispatchEvent(new Event("input"));
    notes[1]!.value = "too light";
    notes[1]!.dispatchEvent(new Event("input"));
    expect(rt.state().comments).toEqual([
      { selector: "#hdr", note: "one line, not two" },
      { selector: "#vc-screen > div:nth-of-type(3) > section > p:nth-of-type(2)", note: "too light" },
    ]);
    for (const c of rt.state().comments) expect(document.querySelectorAll(c.selector)).toHaveLength(1);
    expect(document.querySelector(rt.state().comments[1]!.selector)!.textContent).toBe("two");
    expect(Array.from(document.querySelectorAll(".vc-pin")).map((p) => p.textContent)).toEqual(["1", "2"]);
    expect(document.querySelectorAll(".vc-outline")).toHaveLength(2);
    expect(rt.state().choices).toEqual([]);
  });

  it("passes up keys it does not use, but not C, Ctrl/Cmd combos or typing", () => {
    // Its own list: runtimes from earlier tests still listen on this document.
    const mine: unknown[] = [];
    install(document, (m) => mine.push(m));
    const keys = () => mine.filter((m) => (m as { type?: string }).type === "key");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "[", code: "BracketLeft", altKey: true, bubbles: true }));
    expect(keys()).toEqual([
      { vc: "screen", type: "key", key: "f", code: "KeyF", shift: false, alt: false },
      { vc: "screen", type: "key", key: "[", code: "BracketLeft", shift: false, alt: true },
    ]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", shiftKey: true, metaKey: true, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, bubbles: true }));
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", bubbles: true }));
    expect(keys()).toHaveLength(2);
  });

  it("a note field: Enter leaves it, Shift+Enter adds a line", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setCommentMode(true);
    click($('[data-choice="a"]'));
    const note = document.querySelector<HTMLTextAreaElement>(".vc-comment textarea")!;
    note.focus();
    const shift = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
    note.dispatchEvent(shift);
    expect(shift.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(note);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    note.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(note);
  });

  it("Esc Esc leaves a field in the screen; one Esc, or Esc then a key then Esc, does not", () => {
    install(document, (m) => posted.push(m));
    const field = document.createElement("input");
    document.querySelector("#vc-screen")!.append(field);
    field.focus();
    const key = (k: string) => field.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    key("Escape");
    expect(document.activeElement).toBe(field);
    key("a");
    key("Escape");
    expect(document.activeElement).toBe(field);
    key("Escape");
    expect(document.activeElement).not.toBe(field);
  });

  it("comment mode: clicking a choice comments instead of picking; C toggles and tells the parent", () => {
    const rt = install(document, (m) => posted.push(m));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
    expect(rt.commentMode()).toBe(true);
    expect(posted).toContainEqual({ vc: "screen", type: "comment-mode", on: true });
    click($('[data-choice="a"]'));
    expect(rt.state().choices).toEqual([]);
    expect(rt.state().comments).toHaveLength(1);
    document.querySelector<HTMLButtonElement>(".vc-comment button")!.click();
    expect(rt.state().comments).toHaveLength(0);
  });

  it("a comment on a rank row names the row by data-item, also after the row moves (Phase 5, rank-slider-v4)", () => {
    document.body.innerHTML = `<main id="vc-screen"><ol data-rank="rail_priority"><li data-item="approvals">Approval cards</li><li data-item="questions">Question stub</li></ol></main>`;
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    click(document.querySelectorAll("[data-rank] > li")[1]!);
    rt.handle({ vc: "parent", type: "comment-mode", on: false });
    document.querySelectorAll("[data-rank] > li")[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
    expect(rt.state().ranks.rail_priority).toEqual(["questions", "approvals"]);
    const sel = rt.state().comments[0]!.selector;
    expect(sel).toBe('[data-rank="rail_priority"] > [data-item="questions"]');
    expect(document.querySelector(sel)!.getAttribute("data-item")).toBe("questions");
  });

  it("a pin follows its element when a slider moves it (Phase 5: 'where is this comment?')", () => {
    const rt = install(document, (m) => posted.push(m));
    const target = $("#hdr") as HTMLElement;
    let left = 100;
    target.getBoundingClientRect = () => ({ left, top: 50, width: 200, height: 20, right: left + 200, bottom: 70, x: left, y: 50, toJSON: () => ({}) }) as DOMRect;
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 150, clientY: 60 }));
    const pin = $(".vc-pin") as HTMLElement;
    const outline = $(".vc-outline") as HTMLElement;
    expect([pin.style.left, pin.style.top]).toEqual(["150px", "60px"]);
    left = 180;
    const range = $('input[name="spacing"]') as HTMLInputElement;
    range.value = "20";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    expect(pin.style.left).toBe("230px");
    expect(outline.style.left).toBe("177px");
    left = 40;
    window.dispatchEvent(new Event("resize"));
    expect(pin.style.left).toBe("90px");
  });

  it("each note sits beside its pin; the top-right index jumps to and removes comments", () => {
    const rt = install(document, (m) => posted.push(m));
    const target = $("#hdr") as HTMLElement;
    target.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 20, right: 300, bottom: 70, x: 100, y: 50, toJSON: () => ({}) }) as DOMRect;
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 150, clientY: 60 }));
    const card = $(".vc-comment") as HTMLElement;
    expect([card.style.left, card.style.top]).toEqual(["166px", "50px"]);
    const note = card.querySelector("textarea")!;
    note.value = "tighten";
    note.dispatchEvent(new Event("input"));
    const item = $(".vc-comments .vc-index-item") as HTMLElement;
    expect(item.textContent).toContain("tighten");
    (document.activeElement as HTMLElement).blur();
    item.click();
    expect(document.activeElement).toBe(note);
    item.querySelector("button")!.click();
    expect(rt.state().comments).toHaveLength(0);
    expect(document.querySelector(".vc-comment")).toBeNull();
  });

  it("collect answers with the full state", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="a"]'));
    rt.handle({ vc: "parent", type: "collect" });
    const collected = posted.at(-1) as Extract<FrameMsg, { type: "collected" }>;
    expect(collected.type).toBe("collected");
    expect(Object.keys(collected.state).sort()).toEqual(["choices", "comments", "fields", "labels", "ranks", "recommended", "sliders"]);
    expect(collected.summary).toBe("Picked: A · 1 slider");
  });

  it("Compare fixes: footer names the option title, never fields; rank-row comments name the row; the list gets a column", () => {
    document.body.innerHTML = SCREEN.replace('<h3>B</h3>', '<div class="letter">B</div><h3>One-line bar <span class="recommended">Recommended</span></h3>');
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"]'));
    const last = () => posted.filter((m) => m.type === "state").at(-1) as { summary: string };
    expect(last().summary).toBe("Picked: One-line bar · 1 slider");
    expect(last().summary).not.toContain("field");

    expect(document.body.classList.contains("vc-has-comments")).toBe(false);
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    click($("[data-rank] > li:nth-child(2) .vc-rank-n"));
    click($("[data-rank] > li:nth-child(3) .vc-rank-label"));
    const sels = rt.state().comments.map((c) => c.selector);
    expect(sels[0]).toBe('[data-rank="widgets"] > [data-item="Activity"]');
    expect(sels.map((s) => document.querySelector(s))).toEqual([$("[data-rank] > li:nth-child(2)"), $("[data-rank] > li:nth-child(3)")]);
    expect(sels.join()).not.toContain("span");
    expect(document.body.classList.contains("vc-has-comments")).toBe(true);
    document.querySelectorAll<HTMLButtonElement>(".vc-comment button").forEach((b) => b.click());
    expect(document.body.classList.contains("vc-has-comments")).toBe(false);
  });
});

describe("src/runtime: summarize", () => {
  it("matches the contract's footer lines", () => {
    const empty = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [] };
    expect(summarize({ ...empty, choices: ["Toolbar"], comments: [{ selector: "a", note: "b" }] }, false)).toBe("Picked: Toolbar · 1 comment");
    expect(summarize({ ...empty, sliders: { a: 1, b: 2 }, comments: [{ selector: "a", note: "" }, { selector: "b", note: "" }] }, true)).toBe("Rank set · 2 sliders · 2 comments");
    expect(summarize(empty, false)).toBe("Nothing picked yet");
  });
  it("selectorFor prefers a unique id", () => {
    document.body.innerHTML = SCREEN;
    expect(selectorFor($("#hdr"), $("#vc-screen"))).toBe("#hdr");
  });
  it("selectorFor on the screen background names the screen, never a dangling '>' (live Phase 5)", () => {
    document.body.innerHTML = SCREEN;
    expect(selectorFor($("#vc-screen"), $("#vc-screen"))).toBe("#vc-screen");
    expect(selectorFor($("#vc-screen > form"), $("#vc-screen"))).toBe("#vc-screen > form");
    for (const el of Array.from(document.querySelectorAll("#vc-screen, #vc-screen *"))) {
      const sel = selectorFor(el, $("#vc-screen"));
      expect(sel).not.toMatch(/>\s*$/);
      expect(document.querySelector(sel)).toBe(el);
    }
  });
});

describe("src/runtime: labels and recommendation", () => {
  it("collects the titles of picked and recommended options, and the recommended values", () => {
    document.body.innerHTML = `
<main id="vc-screen">
  <div class="options">
    <div class="option" data-choice="a"><div class="letter">A</div><div class="content"><h3>Sidebar</h3></div></div>
    <div class="option" data-choice="b"><div class="letter">B</div><div class="content"><h3>Toolbar <span class="recommended">Recommended</span></h3></div></div>
    <div class="option" data-choice="c"><div class="letter">C</div><div class="content"><h3>Tabs</h3></div></div>
  </div>
</main>`;
    const rt = install(document, (m) => posted.push(m));
    expect(rt.state().recommended).toEqual(["b"]);
    expect(rt.state().labels).toEqual({ b: "Toolbar" });
    click($('[data-choice="a"]'));
    expect(rt.state().labels).toEqual({ a: "Sidebar", b: "Toolbar" });
  });

  it("is empty when nothing is recommended or picked", () => {
    const rt = install(document, (m) => posted.push(m));
    expect(rt.state().recommended).toEqual([]);
    expect(rt.state().labels).toEqual({});
  });
});

describe("src/runtime: restore after a reload", () => {
  /** Makes picks of every kind on a fresh screen and returns the state the frame reported. */
  function pick() {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"]'));
    click($('[data-choice="x"]'));
    click($('[data-choice="y"]'));
    ($('input[name="title"]') as HTMLInputElement).value = "Renamed";
    ($('input[name="empty"]') as HTMLInputElement).checked = false;
    ($('input[name="size"][value="s"]') as HTMLInputElement).checked = true;
    ($("select") as HTMLSelectElement).value = "light";
    document.querySelectorAll("[data-rank] > li")[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
    const range = $('input[name="spacing"]') as HTMLInputElement;
    range.value = "20";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    click($("#hdr"));
    const note = $(".vc-comment textarea") as HTMLTextAreaElement;
    note.value = "taller";
    note.dispatchEvent(new Event("input"));
    return rt.state();
  }

  /** The page reloads: same markup, a new runtime, nothing picked. */
  function reload() {
    document.documentElement.removeAttribute("style");
    document.body.className = "";
    document.body.innerHTML = SCREEN;
    posted = [];
    return install(document, (m) => posted.push(m));
  }

  it("apply puts back choices, fields, rank order, sliders and comments", () => {
    const saved = pick();
    const rt = reload();
    expect(rt.state().choices).toEqual([]);
    rt.handle({ vc: "parent", type: "restore", state: saved });
    const s = rt.state();
    expect(s.choices).toEqual(saved.choices);
    expect(s.fields).toEqual({ title: "Renamed", empty: "false", size: "s", theme: "light" });
    expect(s.ranks).toEqual(saved.ranks);
    expect(s.sliders).toEqual({ spacing: 20 });
    expect(s.comments).toEqual([{ selector: "#hdr", note: "taller" }]);
    expect($(".vc-slider-value").textContent).toBe("20 px");
    expect(document.documentElement.style.getPropertyValue("--spacing")).toBe("20px");
    expect(document.documentElement.style.getPropertyValue("--rank-widgets-Team_load")).toBe("2");
    expect((posted.filter((m) => m.type === "state").at(-1) as { summary: string }).summary).toContain("Rank set");
  });

  it("restoring logs no clicks or comments as events and does not steal focus", () => {
    const saved = pick();
    const rt = reload();
    rt.apply(saved);
    expect(posted.filter((m) => m.type === "event")).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });

  it("skips what no longer fits the screen and ignores junk", () => {
    const rt = reload();
    rt.apply({
      choices: ["a", "gone", 7],
      fields: { title: 5, nope: "x" },
      ranks: { widgets: ["Team load", "Unknown"] },
      sliders: { spacing: "wide" },
      comments: [{ selector: "#missing", note: "x" }, { selector: "<<bad", note: "y" }, { selector: "#hdr" }, { selector: "#hdr", note: "kept" }],
    });
    const s = rt.state();
    expect(s.choices).toEqual(["a"]);
    expect(s.fields.title).toBe("Team overview");
    expect(s.ranks.widgets).toEqual(["Team load", "Open tickets", "Activity"]);
    expect(s.sliders).toEqual({ spacing: 8 });
    expect(s.comments).toEqual([{ selector: "#hdr", note: "kept" }]);
    for (const junk of [null, "x", [], 3]) expect(() => rt.apply(junk)).not.toThrow();
  });

  it("carried comments are tagged with their screen and come back as carried: true", () => {
    const rt = reload();
    rt.handle({ vc: "parent", type: "restore", state: { choices: ["b"], fields: {}, ranks: {}, sliders: {}, comments: [{ selector: "#hdr", note: "taller" }] }, from: "layout.html", carried: true });
    expect(rt.state().choices).toEqual(["b"]);
    expect(rt.state().comments).toEqual([{ selector: "#hdr", note: "taller", carried: true }]);
    expect($(".vc-comment .vc-from").textContent).toBe("from layout.html");
    // A reload restores the draft: the flag rides along in the state, the tag comes back.
    const draft = rt.state();
    const again = reload();
    again.handle({ vc: "parent", type: "restore", state: draft, from: "layout.html" });
    expect(again.state().comments).toEqual([{ selector: "#hdr", note: "taller", carried: true }]);
    expect($(".vc-comment .vc-from").textContent).toBe("from layout.html");
    // A comment the user adds on the new version is not carried.
    again.handle({ vc: "parent", type: "comment-mode", on: true });
    click($("section"));
    expect(again.state().comments.map((c) => c.carried ?? false)).toEqual([true, false]);
  });

  it("a second restore replaces the comments instead of adding to them", () => {
    const rt = reload();
    const state = { choices: [], fields: {}, ranks: {}, sliders: {}, comments: [{ selector: "#hdr", note: "taller" }] };
    rt.apply(state);
    rt.apply(state);
    expect(rt.state().comments).toEqual([{ selector: "#hdr", note: "taller" }]);
    expect(document.querySelectorAll(".vc-pin")).toHaveLength(1);
    rt.apply({ ...state, comments: [] });
    expect(rt.state().comments).toEqual([]);
    expect(document.querySelectorAll(".vc-pin, .vc-comment, .vc-outline")).toHaveLength(0);
  });
});

describe("src/runtime: the server's caps stop the user, not Send", () => {
  it("comment notes and text fields take at most CAPS.value characters; a restore cuts longer ones", () => {
    const rt = install(document, (m) => posted.push(m));
    expect(($('input[name="title"]') as HTMLInputElement).maxLength).toBe(CAPS.value);
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    click($("#hdr"));
    expect(($(".vc-comment textarea") as HTMLTextAreaElement).maxLength).toBe(CAPS.value);
    rt.apply({ comments: [{ selector: "#hdr", note: "x".repeat(CAPS.value + 5) }] });
    expect(rt.state().comments[0]!.note).toHaveLength(CAPS.value);
  });

  it("stops at CAPS.entries comments", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    for (let i = 0; i < CAPS.entries + 3; i++) click($("#hdr"));
    expect(rt.state().comments).toHaveLength(CAPS.entries);
  });

  it("cuts a rank item's text to CAPS.label", () => {
    document.querySelector("[data-rank] > li")!.textContent = "y".repeat(CAPS.label + 10);
    const rt = install(document, (m) => posted.push(m));
    expect(rt.state().ranks.widgets![0]).toHaveLength(CAPS.label);
  });
});

describe("src/runtime: Esc in Edit mode", () => {
  it("one Esc in the text being edited ends Edit mode and leaves the text", () => {
    document.querySelector("#hdr")!.setAttribute("data-editable", "");
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "edit-mode", on: true });
    const el = $("#hdr") as HTMLElement;
    // jsdom does not compute isContentEditable from the attribute.
    Object.defineProperty(el, "isContentEditable", { get: () => el.hasAttribute("contenteditable") });
    el.tabIndex = 0;
    el.focus();
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).not.toBe(el);
    expect(el.hasAttribute("contenteditable")).toBe(false);
    expect(posted.filter((m) => m.type === "edit-mode").at(-1)).toMatchObject({ on: false });
  });
});

describe("triage card (the /vc:triage markup, src/plugin/skills/triage/card.md)", () => {
  /** One thread card as card.md writes it: header, quote, code lines with ids, three choices, a reply field. */
  const card = (k: number) => `
  <section class="wf-card" id="t${k}">
    <div class="wf-head"><a href="#">src/a.ts:${k + 15}</a><span class="wf-who">reviewer</span><span class="wf-tag">Bug</span></div>
    <blockquote class="wf-quote"><b>reviewer:</b> comment ${k}</blockquote>
    <pre class="wf-code">${[k + 14, k + 15, k + 16].map((n) => `<span id="t${k}-L${n}">${n}  line ${n}</span>`).join("")}</pre>
    <p class="wf-rec"><b>Recommendation:</b> fix it.</p>
    <div class="options">
      <div class="option" data-choice="t${k}-fix"><div class="letter">F</div><div class="content"><h3>Fix <span class="recommended">Recommended</span></h3></div></div>
      <div class="option" data-choice="t${k}-reply"><div class="letter">R</div><div class="content"><h3>Reply only</h3></div></div>
      <div class="option" data-choice="t${k}-skip"><div class="letter">S</div><div class="content"><h3>Skip</h3></div></div>
    </div>
    <label class="wf-reply">Reply (max 2000 characters)<textarea name="t${k}-text">Draft ${k}</textarea></label>
  </section>`;

  beforeEach(() => {
    document.body.innerHTML = `<main id="vc-screen">${Array.from({ length: 15 }, (_, i) => card(i + 1)).join("")}</main>`;
  });

  it("a full page of 15 cards stays under the entry caps: one pick and one field per card", () => {
    const rt = install(document, (m) => posted.push(m));
    for (let k = 1; k <= 15; k++) click($(`[data-choice="t${k}-${k % 3 === 0 ? "skip" : "fix"}"]`));
    const s = rt.state();
    expect(s.choices).toHaveLength(15);
    expect(Object.keys(s.fields)).toHaveLength(15);
    expect(s.recommended).toHaveLength(15);
    expect(s.choices.length).toBeLessThanOrEqual(CAPS.entries);
    expect(Object.keys(s.fields).length).toBeLessThanOrEqual(CAPS.entries);
    expect(s.fields["t4-text"]).toBe("Draft 4");
  });

  it("picks in two cards both survive: each card's .options is its own group", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="t1-reply"]'));
    click($('[data-choice="t2-skip"]'));
    click($('[data-choice="t1-fix"]'));
    expect(rt.state().choices).toEqual(["t1-fix", "t2-skip"]);
  });

  it("a comment on a code line names the line: #t<k>-L<n>", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.handle({ vc: "parent", type: "comment-mode", on: true });
    click($("#t3-L17"));
    const note = $(".vc-comment textarea") as HTMLTextAreaElement;
    note.value = "say why this line moved";
    note.dispatchEvent(new Event("input"));
    expect(rt.state().comments).toEqual([{ selector: "#t3-L17", note: "say why this line moved" }]);
  });
});
