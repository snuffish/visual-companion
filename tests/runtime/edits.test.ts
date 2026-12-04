// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { install } from "../../src/runtime/index";

const SCREEN = `
<main id="vc-screen">
  <h2 data-editable id="title">Account settings</h2>
  <div class="options">
    <div class="option" data-choice="a"><h3>Plain</h3><button class="wf-btn" data-editable>Save</button></div>
    <div class="option" data-choice="b"><h3>Split</h3><p data-editable>Keep your changes</p></div>
  </div>
  <p id="fixed">Not editable</p>
</main>`;

let posted: FrameMsg[];
const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
const key = (k: string, target: EventTarget = document.body) => target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const type = (el: HTMLElement, text: string) => {
  el.textContent = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const modes = () => posted.filter((m): m is Extract<FrameMsg, { type: "edit-mode" }> => m.type === "edit-mode");

beforeEach(() => {
  document.body.className = "";
  document.body.innerHTML = SCREEN;
  posted = [];
});

describe("runtime Edit mode", () => {
  it("tells the pane Edit is available only when the screen marks text editable", () => {
    install(document, (m) => posted.push(m));
    expect(modes().at(-1)).toEqual({ vc: "screen", type: "edit-mode", on: false, available: true });
    document.body.innerHTML = `<main id="vc-screen"><p>plain</p></main>`;
    posted = [];
    install(document, (m) => posted.push(m));
    expect(modes().at(-1)?.available).toBe(false);
  });

  it("E makes marked text editable, plain text only; Esc and E leave", () => {
    const rt = install(document, (m) => posted.push(m));
    key("e");
    expect(rt.editMode()).toBe(true);
    expect($("#title").getAttribute("contenteditable")).toBe("plaintext-only");
    expect($("#fixed").hasAttribute("contenteditable")).toBe(false);
    expect(document.body.classList.contains("vc-editing")).toBe(true);
    key("Escape");
    expect(rt.editMode()).toBe(false);
    expect($("#title").hasAttribute("contenteditable")).toBe(false);
    rt.handle({ vc: "parent", type: "edit-mode", on: true });
    expect(rt.editMode()).toBe(true);
    expect(modes().at(-1)?.on).toBe(true);
  });

  it("reports each changed text with its selector, option, before and after; the footer counts them", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setEditMode(true);
    type($('[data-choice="a"] [data-editable]'), "Save changes");
    type($("#title"), "Your account");
    expect(rt.state().edits).toEqual([
      { selector: "#title", before: "Account settings", after: "Your account" },
      { selector: expect.stringContaining("button"), choice: "a", before: "Save", after: "Save changes" },
    ]);
    expect(rt.state().labels).toMatchObject({ a: "Plain" });
    expect($("#title").hasAttribute("data-vc-edited")).toBe(true);
    const last = posted.filter((m) => m.type === "state").at(-1) as Extract<FrameMsg, { type: "state" }>;
    expect(last.summary).toBe("2 edits");
    // Typing it back as it was is no edit.
    type($("#title"), "Account settings");
    expect(rt.state().edits).toHaveLength(1);
    expect($("#title").hasAttribute("data-vc-edited")).toBe(false);
  });

  it("clicks in Edit mode pick nothing", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setEditMode(true);
    click($('[data-choice="b"] h3'));
    click($('[data-choice="b"] [data-editable]'));
    expect(rt.state().choices).toEqual([]);
    rt.setEditMode(false);
    click($('[data-choice="b"] h3'));
    expect(rt.state().choices).toEqual(["b"]);
  });

  it("one mode at a time: Comment or Draw turn Edit off, and Edit turns them off", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.setEditMode(true);
    rt.setCommentMode(true);
    expect(rt.editMode()).toBe(false);
    expect(modes().at(-1)?.on).toBe(false);
    rt.setEditMode(true);
    expect(rt.commentMode()).toBe(false);
    rt.setDrawMode(true);
    expect(rt.editMode()).toBe(false);
    rt.setEditMode(true);
    expect(rt.drawMode()).toBe(false);
  });

  it("puts edits back on restore where the selector still finds editable text", () => {
    const rt = install(document, (m) => posted.push(m));
    rt.apply({ edits: [{ selector: "#title", before: "Account settings", after: "Your account" }, { selector: "#fixed", before: "x", after: "hacked" }, { selector: "#gone", before: "x", after: "y" }, { selector: "[[bad", after: "y" }] });
    expect($("#title").textContent).toBe("Your account");
    expect($("#fixed").textContent).toBe("Not editable");
    expect(rt.state().edits).toEqual([{ selector: "#title", before: "Account settings", after: "Your account" }]);
    // A later restore without them puts the text back as written.
    rt.apply({});
    expect($("#title").textContent).toBe("Account settings");
  });
});
