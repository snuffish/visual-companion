// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractChip, contractLine } from "../../../src/web/chrome/ContractChip";
import { initialState, reduce, type Action } from "../../../src/web/state/state";

afterEach(cleanup);

const hello = (contract: unknown) =>
  ({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t", messages: [], cards: [], openScreens: [], busy: false, handover: null, stopped: false, contract }) as unknown as Action;

describe("build contract chip", () => {
  it("the reducer takes the contract from hello and from contract messages", () => {
    let s = reduce(initialState, hello({ screen: "a.html", state: "agreed", rows: 3, open: 0 }));
    expect(s.contract).toMatchObject({ state: "agreed" });
    s = reduce(s, { type: "contract", contract: { screen: "a.html", state: "built", rows: 3, open: 0 } });
    expect(s.contract?.state).toBe("built");
    s = reduce(s, hello(undefined));
    expect(s.contract).toBeNull();
  });

  it("counts the stages passed and left, with the stage and open rows in its name", () => {
    const { container, rerender } = render(<ContractChip contract={{ screen: "a.html", state: "built", rows: 3, open: 0 }} />);
    expect(container.querySelector(".contract-chip")?.textContent).toBe("contract✓3○2");
    expect(screen.getByLabelText(/a\.html: Built/)).toBeTruthy();
    rerender(<ContractChip contract={{ screen: "a.html", state: "proposed", rows: 3, open: 2 }} />);
    expect(container.querySelector(".contract-chip")?.textContent).toBe("contract✓1○4");
    expect(screen.getByLabelText(/2 of 3 rows need a change/)).toBeTruthy();
    rerender(<ContractChip contract={{ screen: "a.html", state: "approved", rows: 3, open: 0 }} />);
    expect(container.querySelector(".contract-chip")?.textContent).toBe("contract✓5");
  });

  it("gives the phone menu the same line", () => {
    expect(contractLine({ screen: "a.html", state: "compared", rows: 3, open: 0 })).toBe("✓4 ○1");
    expect(contractLine({ screen: "a.html", state: "approved", rows: 3, open: 0, recorded: "docs/decisions/0001-a.md" })).toBe("✓5 · Saved");
  });

  it("offers Save to repo once approved, and shows Saved after", () => {
    const onSave = vi.fn();
    const { rerender } = render(<ContractChip contract={{ screen: "a.html", state: "compared", rows: 3, open: 0 }} onSave={onSave} />);
    expect(screen.queryByRole("button", { name: "Save to repo" })).toBeNull();
    rerender(<ContractChip contract={{ screen: "a.html", state: "approved", rows: 3, open: 0 }} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Save to repo" }));
    expect(onSave).toHaveBeenCalledWith("a.html");
    rerender(<ContractChip contract={{ screen: "a.html", state: "approved", rows: 3, open: 0, recorded: "docs/decisions/0001-a.md" }} onSave={onSave} />);
    expect(screen.queryByRole("button", { name: "Save to repo" })).toBeNull();
    expect(screen.getByTitle("Decision record: docs/decisions/0001-a.md").textContent).toContain("Saved");
  });
});
