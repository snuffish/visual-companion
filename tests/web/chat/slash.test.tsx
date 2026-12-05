// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Composer, matchCommands } from "../../../src/web/chat/Composer";
import { reduce, initialState } from "../../../src/web/state/state";

afterEach(cleanup);

const commands = [
  { name: "compact", description: "Free up context", argumentHint: "[focus]" },
  { name: "commit", description: "Commit the change", argumentHint: "" },
  { name: "review", description: "Review code", argumentHint: "" },
  { name: "init", description: "Set up CLAUDE.md", argumentHint: "" },
];

describe("matchCommands", () => {
  it("matches a leading slash token by prefix, then by substring", () => {
    expect(matchCommands("/co", commands).map((c) => c.name)).toEqual(["compact", "commit"]);
    expect(matchCommands("/view", commands).map((c) => c.name)).toEqual(["review"]);
    expect(matchCommands("/", commands)).toHaveLength(4);
  });
  it("stays closed for plain text and once arguments start", () => {
    expect(matchCommands("hello /co", commands)).toEqual([]);
    expect(matchCommands("/compact now", commands)).toEqual([]);
  });
});

// The menu's keys and clicks are in tests/e2e/slash-menu.e2e.ts: it needs a real browser.
describe("composer slash menu", () => {
  it("the box is ui-sdk's trigger menu field, named, and closed until a / is typed", () => {
    render(<Composer disabled={false} value="" onChange={() => {}} onSend={() => {}} commands={commands} />);
    const box = screen.getByRole("textbox", { name: "Message Claude" });
    expect(box.getAttribute("data-slot")).toBe("trigger-menu-input");
    expect(box.hasAttribute("data-closed")).toBe(true);
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("commands state", () => {
  it("takes commands from hello and later updates", () => {
    const s = reduce(initialState, { type: "commands", commands });
    expect(s.commands).toHaveLength(4);
  });
});
