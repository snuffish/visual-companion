// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ContractChip } from "../../web/src/ContractChip";
import { initialState, reduce, type Action } from "../../web/src/state";

afterEach(cleanup);

const hello = (contract: unknown) =>
  ({ type: "hello", context: { cwd: "/r", forkOf: null, sessionId: null }, auth: "subscription", threadId: "t", messages: [], cards: [], screen: null, busy: false, handover: null, stopped: false, contract }) as unknown as Action;

describe("build contract chip", () => {
  it("the reducer takes the contract from hello and from contract messages", () => {
    let s = reduce(initialState, hello({ screen: "a.html", state: "agreed", rows: 3, open: 0 }));
    expect(s.contract).toMatchObject({ state: "agreed" });
    s = reduce(s, { type: "contract", contract: { screen: "a.html", state: "built", rows: 3, open: 0 } });
    expect(s.contract?.state).toBe("built");
    s = reduce(s, hello(undefined));
    expect(s.contract).toBeNull();
  });

  it("marks the steps reached, and open rows while proposed", () => {
    const { container, rerender } = render(<ContractChip contract={{ screen: "a.html", state: "built", rows: 3, open: 0 }} />);
    expect(Array.from(container.querySelectorAll(".contract-step.done")).map((e) => e.textContent)).toEqual(["Agreed", "→Built"]);
    rerender(<ContractChip contract={{ screen: "a.html", state: "proposed", rows: 3, open: 2 }} />);
    expect(screen.getByText("2 open")).toBeTruthy();
    expect(container.querySelectorAll(".contract-step.done")).toHaveLength(0);
  });
});
