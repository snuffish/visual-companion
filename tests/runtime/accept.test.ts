// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { FrameMsg } from "../../src/shared/frame-protocol";
import { install } from "../../src/runtime/index";

let posted: FrameMsg[];
beforeEach(() => {
  posted = [];
});

const OPTIONS = `<main id="vc-screen"><div class="options">
  <div class="option" data-choice="a"><h3>Sidebar</h3></div>
  <div class="option" data-choice="b"><h3>Toolbar <span class="recommended">Recommended</span></h3></div>
</div><textarea name="why"></textarea></main>`;

describe("Accept recommended in the frame (D4)", () => {
  it("is offered on a screen with a recommendation; picks it, clears the others and answers marked acceptedDefault", () => {
    document.body.innerHTML = OPTIONS;
    const rt = install(document, (m) => posted.push(m));
    expect(posted).toContainEqual({ vc: "screen", type: "accept", available: true });
    document.querySelector('[data-choice="a"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(rt.state().choices).toEqual(["a"]);
    rt.handle({ vc: "parent", type: "accept-recommended" });
    const got = posted.filter((m) => m.type === "collected").pop() as Extract<FrameMsg, { type: "collected" }>;
    expect(got.state).toMatchObject({ choices: ["b"], recommended: ["b"], acceptedDefault: true });
    expect(rt.state().choices).toEqual(["b"]);
  });

  it("is not offered with a required field, a rank, a slider, or no recommendation; the message then does nothing", () => {
    for (const extra of ['<input name="n" required>', '<ol data-rank="r"><li>x</li></ol>', '<input type="range" name="s">']) {
      posted = [];
      document.body.innerHTML = OPTIONS.replace("</main>", `${extra}</main>`);
      const rt = install(document, (m) => posted.push(m));
      expect(posted).toContainEqual({ vc: "screen", type: "accept", available: false });
      rt.handle({ vc: "parent", type: "accept-recommended" });
      expect(posted.some((m) => m.type === "collected")).toBe(false);
    }
    posted = [];
    document.body.innerHTML = OPTIONS.replace('<span class="recommended">Recommended</span>', "");
    install(document, (m) => posted.push(m));
    expect(posted).toContainEqual({ vc: "screen", type: "accept", available: false });
  });
});

describe("confidence in the frame (D6)", () => {
  it("reads data-confidence off the recommendation, lowest first; none without a recommendation", () => {
    document.body.innerHTML = `<main id="vc-screen"><div class="options">
      <div class="option" data-choice="a" data-confidence="medium"><h3>A <span class="recommended">Recommended</span></h3></div>
      <div class="option" data-choice="b"><h3>B <span class="recommended" data-confidence="high">Recommended</span></h3></div>
    </div></main>`;
    expect(install(document, () => {}).state().confidence).toBe("medium");
    document.body.innerHTML = `<main id="vc-screen"><div class="options"><div class="option" data-choice="a" data-confidence="low"><h3>A</h3></div></div></main>`;
    expect(install(document, () => {}).state()).not.toHaveProperty("confidence");
  });
});
