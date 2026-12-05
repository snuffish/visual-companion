// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { settle } from "@ui-sdk/core/testing";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import "../setup-ui-sdk";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { AppDialog } from "../../../src/web/ui/AppDialog";
import { AppPopover } from "../../../src/web/ui/AppPopover";

afterEach(cleanup);

function Dialog({ dismissible = true }: { dismissible?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <AppHotkeysRoot>
      <AppDialog scope="test" label="Test dialog" open={open} onOpenChange={setOpen} dismissible={dismissible}>
        <h4>Hello</h4>
      </AppDialog>
    </AppHotkeysRoot>
  );
}

describe("AppDialog", () => {
  it("is a named modal dialog that Escape closes", async () => {
    const user = userEvent.setup();
    render(<Dialog />);
    await act(settle);
    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    expect(dialog.className).toContain("dialog");
    await user.keyboard("{Escape}");
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Test dialog" })).toBeNull();
  });

  it("stays open on Escape while it is not dismissible", async () => {
    const user = userEvent.setup();
    render(<Dialog dismissible={false} />);
    await act(settle);
    await user.keyboard("{Escape}");
    await act(settle);
    expect(screen.getByRole("dialog", { name: "Test dialog" })).toBeTruthy();
  });
});

function Pop({ sticky }: { sticky: boolean }) {
  return (
    <>
      <AppPopover label="Things" popupLabel="Thing list" trigger="Open" sticky={sticky}>
        <p>Inside</p>
      </AppPopover>
      <button>Elsewhere</button>
    </>
  );
}

describe("AppPopover", () => {
  it("names the trigger and the popup apart, and Escape closes it", async () => {
    const user = userEvent.setup();
    render(<Pop sticky={false} />);
    await user.click(screen.getByRole("button", { name: "Things" }));
    await act(settle);
    expect(screen.getByRole("dialog", { name: "Thing list" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Thing list" })).toBeNull();
  });

  it("a sticky popover survives an outside press, a plain one closes", async () => {
    const user = userEvent.setup();
    render(<Pop sticky />);
    await user.click(screen.getByRole("button", { name: "Things" }));
    await act(settle);
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    await act(settle);
    expect(screen.getByRole("dialog", { name: "Thing list" })).toBeTruthy();
    cleanup();
    render(<Pop sticky={false} />);
    await user.click(screen.getByRole("button", { name: "Things" }));
    await act(settle);
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    await act(settle);
    expect(screen.queryByRole("dialog", { name: "Thing list" })).toBeNull();
  });
});
