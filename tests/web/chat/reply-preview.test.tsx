// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../setup-ui-sdk";
import { ChatItem, finalReplies } from "../../../src/web/chat/ChatItem";

afterEach(cleanup);

const text = (content: string) => ({ type: "text", content });
const call = (id: string) => ({ type: "tool-call", id, name: "Bash", arguments: '{"command":"ls"}', state: "input-complete" });
const user = (id: string) => ({ id, role: "user", parts: [text("go")] });
const ai = (id: string, ...parts: unknown[]) => ({ id, role: "assistant", parts });

describe("reply Preview", () => {
  it("marks each turn's final reply, not its status lines", () => {
    const msgs = [user("u1"), ai("a", text("Checking."), call("t1")), ai("b", text("# Done\n\nAll **four** changes.")), user("u2"), ai("c", text("Second turn."))] as never[];
    expect([...finalReplies(msgs)]).toEqual(["b:0", "c:0"]);
  });

  it("leaves a turn that is still running without one", () => {
    const msgs = [user("u1"), ai("a", text("Done.")), user("u2"), ai("b", text("Working on it"))] as never[];
    expect([...finalReplies(msgs, true)]).toEqual(["a:0"]);
  });

  it("opens the reply's own Markdown in the preview modal", () => {
    const msg = ai("b", text("# Done\n\nAll **four** changes.")) as never;
    render(<ChatItem message={msg} replies={new Set(["b:0"])} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const dialog = screen.getByRole("dialog", { name: "File preview" });
    expect(dialog.querySelector("h1")?.textContent).toBe("Done");
    expect(dialog.querySelector("strong")?.textContent).toBe("four");
    fireEvent.click(screen.getByRole("tab", { name: "Code" }));
    expect(dialog.querySelector(".code-preview-src")?.textContent).toBe("# Done\n\nAll **four** changes.");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("adds no Preview to tool lines or other replies", () => {
    const msg = ai("a", text("Checking."), call("t1")) as never;
    render(<ChatItem message={msg} replies={new Set(["b:0"])} />);
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
  });
});
