// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { settle } from "@ui-sdk/core/testing";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ClientMsg, SessionSettings } from "../../../src/shared/protocol";
import { SessionMenu } from "../../../src/web/chrome/SessionMenu";
import { initialState, reduce, type Action } from "../../../src/web/state/state";

afterEach(cleanup);

// jsdom lacks what ui-sdk's popup needs (ui-sdk testing guide › jsdom).
beforeAll(() => {
  HTMLElement.prototype.showPopover = function () {};
  HTMLElement.prototype.hidePopover = function () {};
  Element.prototype.getAnimations = () => [];
  Element.prototype.scrollIntoView = function () {};
  Element.prototype.checkVisibility = () => true;
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  document.elementFromPoint = () => null;
  document.elementsFromPoint = () => [];
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  document.head.append(Object.assign(document.createElement("style"), { textContent: "[popover] { display: block !important }" }));
});

const MODELS: SessionSettings["models"] = [
  { value: "default", displayName: "Default (recommended)", description: "Opus", resolvedModel: "claude-opus-5-5", efforts: ["low", "medium", "high", "max"] },
  { value: "sonnet", displayName: "Sonnet", description: "Fast", resolvedModel: null, efforts: ["low", "medium"] },
];
const settings = (over: Partial<SessionSettings> = {}): SessionSettings => ({ model: null, effort: null, mode: "default", models: MODELS, ...over });

function open(s: SessionSettings, disabled = false) {
  const sent: ClientMsg[] = [];
  const r = render(<SessionMenu settings={s} currentModel="claude-opus-5-5" disabled={disabled} send={(m) => sent.push(m)} />);
  fireEvent.click(screen.getByRole("button", { name: "Model, effort and mode" }));
  const select = (name: string) => screen.getByLabelText(name) as HTMLSelectElement;
  return { sent, select, ...r };
}

describe("session menu", () => {
  it("the reducer takes settings from hello and from session-settings", () => {
    const hello = { type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t", messages: [], cards: [], openScreens: [], busy: false, handover: null, stopped: false, settings: settings() } as unknown as Action;
    let s = reduce(initialState, hello);
    expect(s.settings?.mode).toBe("default");
    s = reduce(s, { type: "session-settings", settings: settings({ model: "sonnet" }) });
    expect(s.settings?.model).toBe("sonnet");
  });

  it("offers the four modes and never bypassPermissions", () => {
    const { select } = open(settings());
    expect(Array.from(select("Mode").options).map((o) => o.value)).toEqual(["default", "acceptEdits", "plan", "auto"]);
  });

  it("sends set-model, with null for Default", () => {
    const { sent, select } = open(settings({ model: "sonnet" }));
    expect(select("Model").value).toBe("sonnet");
    fireEvent.change(select("Model"), { target: { value: "" } });
    expect(sent).toEqual([{ type: "set-model", model: null }]);
    expect(screen.getByText("Default (claude-opus-5-5)")).toBeTruthy();
  });

  it("lists only the efforts the selected model takes", () => {
    const { sent, select } = open(settings({ model: "sonnet" }));
    expect(Array.from(select("Effort").options).map((o) => o.value)).toEqual(["", "low", "medium"]);
    fireEvent.change(select("Effort"), { target: { value: "low" } });
    expect(sent).toEqual([{ type: "set-effort", effort: "low" }]);
  });

  it("warns when a mode lowers approvals", () => {
    open(settings({ mode: "acceptEdits" }));
    expect(screen.getByText(/File edits run without an approval card/)).toBeTruthy();
    cleanup();
    open(settings({ mode: "auto" }));
    expect(screen.getByText(/classifier approves most tools/)).toBeTruthy();
  });

  // Focus moving in and out is in tests/e2e/session-menu.e2e.ts: jsdom does not move it.
  it("the button opens a named dialog it controls, and Escape closes it", async () => {
    const user = userEvent.setup();
    render(<SessionMenu settings={settings()} currentModel={null} disabled={false} send={() => {}} />);
    const trigger = screen.getByRole("button", { name: "Model, effort and mode" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    await act(settle);
    const dialog = screen.getByRole("dialog", { name: "Session settings" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe(dialog.id);
    await user.keyboard("{Escape}");
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Session settings" })).toBeNull();
  });

  it("the selects are disabled while the session is not live", () => {
    const { select } = open(settings(), true);
    expect(select("Model").disabled).toBe(true);
    expect(select("Mode").disabled).toBe(true);
  });
});
