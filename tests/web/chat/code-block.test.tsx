// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../setup-ui-sdk";
import { ChatMarkdown } from "../../../src/web/chat/ChatMarkdown";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("code block copy button", () => {
  it("copies the block's text and says Copied", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<ChatMarkdown source={"Here:\n\n```md\n---\nname: explain\n---\n```\n"} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy" })));
    expect(writeText).toHaveBeenCalledWith("---\nname: explain\n---");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("previews a Markdown block rendered, with its frontmatter, and switches to the raw code", async () => {
    const src = "---\nname: explain\n---\n\n# Map a code area\n\nSome **bold** text.";
    render(<ChatMarkdown source={"```md\n" + src + "\n```\n"} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const dialog = screen.getByRole("dialog", { name: "File preview" });
    expect(dialog.querySelector("h1")?.textContent).toBe("Map a code area");
    expect(dialog.querySelector("strong")?.textContent).toBe("bold");
    expect(dialog.querySelector(".code-preview-front")?.textContent).toBe("name: explain");
    fireEvent.click(screen.getByRole("tab", { name: "Code" }));
    expect(dialog.querySelector(".code-preview-src")?.textContent).toBe(src);
    expect(dialog.querySelector("h1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a non-Markdown block as code only", () => {
    render(<ChatMarkdown source={"```ts\nconst a = 1;\n```\n"} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByRole("dialog").querySelector(".code-preview-src")?.textContent).toBe("const a = 1;");
  });

  it("adds no button to inline code", () => {
    render(<ChatMarkdown source={"Run `npm test` now."} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
