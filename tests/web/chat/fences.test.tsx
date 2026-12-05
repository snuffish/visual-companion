// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatItem } from "../../../src/web/chat/ChatItem";
import { Composer } from "../../../src/web/chat/Composer";
import { insideOpenFence, splitFences } from "../../../src/web/chat/fences";

afterEach(cleanup);

describe("insideOpenFence", () => {
  it("is open after an opening fence and closed after its closing fence", () => {
    expect(insideOpenFence("```markdown")).toBe(true);
    expect(insideOpenFence("```markdown\n# Title")).toBe(true);
    expect(insideOpenFence("```markdown\n# Title\n```")).toBe(false);
    expect(insideOpenFence("plain text")).toBe(false);
  });

  it("ignores inline triple backticks and needs a closing fence as long as the opening one", () => {
    expect(insideOpenFence("use ```x``` here")).toBe(false);
    expect(insideOpenFence("````md\n```\nstill in")).toBe(true);
    expect(insideOpenFence("````md\n```\n````")).toBe(false);
  });
});

describe("splitFences", () => {
  it("splits text and code, keeping the language", () => {
    expect(splitFences("look:\n```markdown\n# Title\n- item1\n```\nthanks")).toEqual([
      { kind: "text", text: "look:" },
      { kind: "code", lang: "markdown", code: "# Title\n- item1" },
      { kind: "text", text: "thanks" },
    ]);
  });

  it("runs an unclosed block to the end", () => {
    expect(splitFences("```\na\nb")).toEqual([{ kind: "code", lang: null, code: "a\nb" }]);
  });
});

function Harness({ onSend }: { onSend: (t: string) => void }) {
  const [value, setValue] = useState("");
  return <Composer disabled={false} value={value} onChange={setValue} onSend={onSend} />;
}

describe("Enter in the composer", () => {
  const box = () => screen.getByLabelText("Message Claude") as HTMLTextAreaElement;
  const typeAndEnter = (text: string) => {
    fireEvent.change(box(), { target: { value: text } });
    box().setSelectionRange(text.length, text.length);
    return fireEvent.keyDown(box(), { key: "Enter" });
  };

  it("leaves Enter to the textarea inside an open fence and sends once it is closed", () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    // fireEvent returns false when the handler called preventDefault.
    expect(typeAndEnter("```markdown")).toBe(true);
    expect(typeAndEnter("```markdown\n# Title")).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    expect(typeAndEnter("```markdown\n# Title\n```")).toBe(false);
    expect(onSend).toHaveBeenCalledWith("```markdown\n# Title\n```");
  });
});

describe("a user message with a fence", () => {
  it("shows the block as code and the rest as text", () => {
    const message = { id: "u", role: "user", parts: [{ type: "text", content: "see:\n```md\n# Title\n```" }] };
    const { container } = render(<ChatItem message={message as never} />);
    const code = container.querySelector(".msg-user .code-block pre code");
    expect(code?.textContent).toBe("# Title");
    expect(code?.className).toBe("language-md");
    expect(container.querySelector(".msg-user")?.textContent).toContain("see:");
    expect(container.querySelector(".msg-user")?.textContent).not.toContain("```");
  });
});
