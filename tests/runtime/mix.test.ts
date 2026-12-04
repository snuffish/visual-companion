// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { install } from "../../src/runtime/index";

const SCREEN = `
<main id="vc-screen">
  <div class="options">
    <div class="option" data-choice="a"><h3>Plain</h3><div data-part="header" id="ha">A header</div><div data-part="footer">A footer</div><p id="pa">text</p></div>
    <div class="option" data-choice="b"><h3>Split</h3><div data-part="header">B header</div><div data-part="footer">B footer</div></div>
    <div class="option" data-choice="c"><h3>Tabbed</h3><div data-part="header">C header</div><div data-part="only-c">C</div></div>
  </div>
</main>`;

let posted: FrameMsg[];
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
const $ = (s: string) => document.querySelector(s)!;
const use = (choice: string, part: string) => $(`[data-choice="${choice}"] [data-part="${part}"] > .vc-part-use`);

beforeEach(() => {
  document.body.className = "";
  document.body.innerHTML = SCREEN;
  posted = [];
});

describe("web/src/screen-runtime/runtime.ts mix and match", () => {
  it("adds a Use button only to parts that two or more options share", () => {
    install(document, (m) => posted.push(m));
    expect(document.querySelectorAll(".vc-part-use")).toHaveLength(5);
    expect($('[data-part="only-c"] .vc-part-use')).toBeNull();
    expect(use("a", "header").textContent).toBe("Use this header");
  });

  it("takes a part from another option without changing the pick, and toggles it back", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"]'));
    click(use("c", "header"));
    expect(rt.state()).toMatchObject({ choices: ["b"], mix: { header: "c" }, labels: { b: "Split", c: "Tabbed" } });
    expect(use("c", "header").getAttribute("aria-pressed")).toBe("true");
    expect($('[data-choice="c"]').classList.contains("selected")).toBe(false);
    const last = posted.filter((m) => m.type === "state").at(-1) as Extract<FrameMsg, { type: "state" }>;
    expect(last.summary).toBe("Picked: Split · header from Tabbed");
    // Another option's header replaces it: one source per part.
    click(use("a", "header"));
    expect(rt.state().mix).toEqual({ header: "a" });
    click(use("a", "header"));
    expect(rt.state().mix).toBeUndefined();
    expect(posted.some((m) => m.type === "event" && m.event.type === "mix")).toBe(true);
  });

  it("drops a part taken from the option that is picked anyway", () => {
    const rt = install(document, (m) => posted.push(m));
    click(use("b", "footer"));
    expect(rt.state().mix).toEqual({ footer: "b" });
    click($('[data-choice="b"]'));
    expect(rt.state().mix).toBeUndefined();
  });

  it("comments name the option and part they sit in", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setCommentMode(true);
    click($("#ha"));
    click($("#pa"));
    expect(rt.state().comments.map(({ selector, choice, part }) => ({ selector, choice, part }))).toEqual([
      { selector: "#ha", choice: "a", part: "header" },
      { selector: "#pa", choice: "a", part: undefined },
    ]);
    expect(rt.state().labels).toEqual({ a: "Plain" });
    // The Use button is not commentable markup: clicking it in comment mode still mixes.
    click(use("b", "header"));
    expect(rt.state().comments).toHaveLength(2);
    expect(rt.state().mix).toEqual({ header: "b" });
  });

  it("apply puts the mix back, skipping parts the screen no longer has", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.apply({ choices: ["a"], mix: { header: "c", footer: "c", gone: "b", bad: 3 } });
    expect(rt.state().mix).toEqual({ header: "c" });
    expect(use("c", "header").classList.contains("vc-part-use")).toBe(true);
    expect($('[data-choice="c"] [data-part="header"]').hasAttribute("data-vc-mixed")).toBe(true);
  });

  it("scores and a mix come back together from one scored container (the /vc:suggest screen)", () => {
    document.body.innerHTML = `
<main id="vc-screen">
  <div class="options" data-criteria="Effort, Risk">
    <div class="option" data-choice="a"><h3>Cache</h3><div data-part="storage">Memory</div><div data-part="rollout">Flag</div></div>
    <div class="option" data-choice="b"><h3>Table</h3><div data-part="storage">SQLite</div><div data-part="rollout">All at once</div></div>
  </div>
</main>`;
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"] [aria-label="Effort for b"] [data-vc-score="2"]'));
    click($('[data-choice="b"]'));
    click(use("a", "rollout"));
    expect(rt.state()).toMatchObject({ choices: ["b"], scores: { b: { Effort: 2 } }, mix: { rollout: "a" } });
  });
});

describe("runtime combined view of a mixed pick", () => {
  const combine = () => $('[data-choice="b"] .vc-combine');
  const lastSummary = () => (posted.filter((m) => m.type === "state").at(-1) as Extract<FrameMsg, { type: "state" }>).summary;

  it("offers Show combined on the single pick only while something is mixed in", () => {
    install(document, (m) => posted.push(m));
    expect(document.querySelector(".vc-combine")).toBeNull();
    click($('[data-choice="b"]'));
    expect(document.querySelector(".vc-combine")).toBeNull();
    click(use("c", "header"));
    expect(combine().textContent).toBe("Show combined");
    expect($('[data-choice="b"] .vc-combine-note').textContent).toBe("header from Tabbed");
  });

  it("swaps the other option's part in place, reports mixSeen, and undoes", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"]'));
    click(use("a", "header"));
    click(combine());
    const own = $('[data-choice="b"] [data-part="header"]:not([data-vc-combined])');
    const copy = $('[data-choice="b"] [data-vc-combined]') as HTMLElement;
    expect(own.hasAttribute("data-vc-swapped")).toBe(true);
    expect(copy.textContent).toBe("A header");
    // The copy is Claude's markup: no Use button, and no duplicate id.
    expect(copy.querySelector(".vc-part-use")).toBeNull();
    expect(copy.id).toBe("");
    expect(copy.getAttribute("data-vc-combined")).toBe("Plain");
    expect(rt.state()).toMatchObject({ choices: ["b"], mix: { header: "a" }, mixSeen: true });
    expect(lastSummary()).toBe("Picked: Split · header from Plain · shown combined");
    // The pick still reads as the option, not the copy's text.
    expect(rt.state().labels?.b).toBe("Split");
    click(combine());
    expect(document.querySelector("[data-vc-combined]")).toBeNull();
    expect(document.querySelector("[data-vc-swapped]")).toBeNull();
    expect(rt.state().mixSeen).toBeUndefined();
    expect(posted.filter((m) => m.type === "event" && m.event.type === "combined").map((m) => (m as unknown as { event: { on: boolean } }).event.on)).toEqual([true, false]);
  });

  it("follows a changed mix and turns off when the pick changes", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"]'));
    click(use("a", "header"));
    click(combine());
    click(use("c", "header"));
    expect($('[data-choice="b"] [data-vc-combined]').textContent).toBe("C header");
    expect(rt.state().mixSeen).toBe(true);
    click($('[data-choice="a"]'));
    expect(document.querySelector("[data-vc-combined]")).toBeNull();
    expect(rt.state().mixSeen).toBeUndefined();
  });

  it("does not count as seen when a mixed part has no place in the pick", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="c"]'));
    click(use("a", "footer"));
    click($('[data-choice="c"] .vc-combine'));
    expect(rt.state().mixSeen).toBeUndefined();
    expect($('[data-choice="c"] .vc-combine-note').textContent).toMatch(/in part/);
  });

  it("sends the combined markup with Collect: Claude's markup, the part swapped, the pick marked", () => {
    const rt = install(document, (m) => posted.push(m));
    click($('[data-choice="b"]'));
    click(use("c", "header"));
    click(combine());
    rt.handle({ vc: "parent", type: "collect" });
    const collected = posted.find((m) => m.type === "collected") as Extract<FrameMsg, { type: "collected" }>;
    expect(collected.state.mixSeen).toBe(true);
    const html = collected.combined!;
    expect(html).toContain("C header");
    expect(html).not.toContain("B header");
    expect(html).not.toContain("vc-");
    expect(html).toMatch(/class="option selected" data-choice="b"/);
    // C's own header is still in C.
    expect(html.match(/C header/g)).toHaveLength(2);
  });

  it("comes back on with restore", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.apply({ choices: ["b"], mix: { header: "c" }, mixSeen: true });
    expect($('[data-choice="b"] [data-vc-combined]').textContent).toBe("C header");
    expect(rt.state().mixSeen).toBe(true);
    rt.apply({ choices: ["b"], mix: { header: "c" } });
    expect(document.querySelector("[data-vc-combined]")).toBeNull();
  });
});
