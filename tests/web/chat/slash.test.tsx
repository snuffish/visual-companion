// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer, matchCommands } from "../../../src/web/chat/components";
import { reduce, initialState } from "../../../src/web/state/state";

afterEach(cleanup);

const commands = [
  { name: "compact", description: "Free up context", argumentHint: "[focus]" },
  { name: "commit", description: "Commit the change", argumentHint: "" },
  { name: "review", description: "Review code", argumentHint: "" },
  { name: "init", description: "Set up CLAUDE.md", argumentHint: "" },
];

function Harness({ onSend }: { onSend: (t: string) => void }) {
  const [v, setV] = useState("");
  return <Composer disabled={false} value={v} onChange={setV} onSend={onSend} commands={commands} />;
}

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

describe("composer slash menu", () => {
  it("opens on /, filters, and Tab completes with a trailing space", () => {
    render(<Harness onSend={vi.fn()} />);
    const box = screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "/co" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Tab" });
    expect(box.value).toBe("/commit ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Enter completes the highlighted command instead of sending, then sends", () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    const box = screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "/rev" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box.value).toBe("/review ");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("/review ");
  });

  it("Enter on a fully typed name sends it", () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    const box = screen.getByLabelText("Message Claude");
    fireEvent.change(box, { target: { value: "/init" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("/init");
  });

  it("Escape closes the menu without the box losing text; a click picks", () => {
    render(<Harness onSend={vi.fn()} />);
    const box = screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "/c" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box.value).toBe("/c");
    fireEvent.change(box, { target: { value: "/co" } });
    fireEvent.mouseDown(screen.getByText("/compact"));
    expect(box.value).toBe("/compact ");
  });
});

describe("commands state", () => {
  it("takes commands from hello and later updates", () => {
    const s = reduce(initialState, { type: "commands", commands });
    expect(s.commands).toHaveLength(4);
  });
});
