// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { install } from "../../src/runtime/index";

let posted: FrameMsg[];
beforeEach(() => {
  posted = [];
  document.body.innerHTML = `<main id="vc-screen"><h1> Transcript   styles
 · round 7</h1><h2>Second</h2><div class="options"><div class="option" data-choice="a">A</div></div></main>`;
});

describe("the frame's title, pinch and pan", () => {
  it("reports the first h1 or h2, whitespace squeezed", () => {
    install(document, (m) => posted.push(m));
    expect(posted).toContainEqual({ vc: "screen", type: "title", title: "Transcript styles · round 7" });
  });

  it("reports no title when the screen has no heading", () => {
    document.body.innerHTML = '<main id="vc-screen"><div class="option" data-choice="a">A</div></main>';
    install(document, (m) => posted.push(m));
    expect(posted.some((m) => m.type === "title")).toBe(false);
  });

  it("Ctrl+wheel asks for a zoom step and is not left to the browser; a plain wheel scrolls as usual", () => {
    install(document, (m) => posted.push(m));
    const plain = new WheelEvent("wheel", { deltaY: 40, cancelable: true });
    document.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    const pinch = new WheelEvent("wheel", { deltaY: -40, ctrlKey: true, cancelable: true });
    document.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    expect(posted).toContainEqual({ vc: "screen", type: "zoom", dir: 1 });
  });

  it("Space held with a drag asks the pane to scroll by the distance moved, and stops when Space is released", () => {
    install(document, (m) => posted.push(m));
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", cancelable: true }));
    document.dispatchEvent(new MouseEvent("mousedown", { screenX: 100, screenY: 100, cancelable: true }));
    document.dispatchEvent(new MouseEvent("mousemove", { screenX: 90, screenY: 130, buttons: 1 }));
    expect(posted).toContainEqual({ vc: "screen", type: "pan", dx: 10, dy: -30 });
    document.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " " }));
    posted = [];
    document.dispatchEvent(new MouseEvent("mousemove", { screenX: 50, screenY: 50, buttons: 1 }));
    expect(posted.some((m) => m.type === "pan")).toBe(false);
  });

  it("Space on a focused control is left to the control", () => {
    document.body.insertAdjacentHTML("beforeend", "<button id=b>go</button>");
    install(document, (m) => posted.push(m));
    const space = new KeyboardEvent("keydown", { code: "Space", key: " ", cancelable: true, bubbles: true });
    document.getElementById("b")!.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(false);
  });
});
