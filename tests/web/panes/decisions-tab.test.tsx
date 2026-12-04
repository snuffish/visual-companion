// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecordSummary } from "../../../src/shared/protocol";
import { filterRecords, withoutTitle } from "../../../src/web/panes/DecisionsTab";
import { HistoryPanel } from "../../../src/web/panes/HistoryPanel";
import { AppHotkeysRoot } from "../../../src/web/chrome/Hotkeys";
import { initialState, reduce } from "../../../src/web/state/state";
import { ContractChip } from "../../../src/web/chrome/ContractChip";

afterEach(cleanup);

const r = (id: string, over: Partial<RecordSummary> = {}): RecordSummary => ({
  id,
  status: "active",
  title: `${id}. settings`,
  topic: "settings",
  date: "2026-12-04",
  screen: "settings.html",
  files: ["src/settings.tsx"],
  pick: "Icons",
  supersedes: null,
  supersededBy: null,
  revoked: null,
  hasMockup: true,
  ...over,
});

const list = [r("0003", { supersedes: "0002" }), r("0002", { status: "superseded", supersededBy: "0003", topic: "toolbar", files: ["src/toolbar.tsx"] }), r("0001", { status: "legacy", title: "0001. old", topic: null, files: [], pick: null })];

function panel(over: Partial<Parameters<typeof HistoryPanel>[0]> = {}) {
  const props = {
    sessions: [],
    current: null,
    currentCwd: "/r",
    preview: null,
    matches: null,
    onPreview: vi.fn(),
    onSearch: vi.fn(),
    onContinue: vi.fn(),
    onNew: vi.fn(),
    onClose: vi.fn(),
    records: { root: "/r", list },
    record: null,
    onListRecords: vi.fn(),
    onOpenRecord: vi.fn(),
    ...over,
  };
  return { props, ...render(<AppHotkeysRoot><HistoryPanel {...props} /></AppHotkeysRoot>) };
}

describe("History: Decisions tab", () => {
  it("filters by number, topic or file", () => {
    expect(filterRecords(list, "toolbar.tsx").map((x) => x.id)).toEqual(["0002"]);
    expect(filterRecords(list, "SETTINGS").map((x) => x.id)).toEqual(["0003", "0002"]);
    expect(filterRecords(list, "0001").map((x) => x.id)).toEqual(["0001"]);
    expect(filterRecords(list, " ").length).toBe(3);
    expect(withoutTitle("# 0003. x\n\n- **Status:** Approved\n")).toBe("- **Status:** Approved\n");
  });

  it("the reducer keeps the list and the record opened last", () => {
    let s = reduce(initialState, { type: "records", root: "/r", records: list });
    expect(s.records?.list).toHaveLength(3);
    s = reduce(s, { type: "record", id: "0002", md: "# x", mockupUrl: "http://s/cap/k/record-0002/" });
    expect(s.record).toEqual({ id: "0002", md: "# x", mockupUrl: "http://s/cap/k/record-0002/" });
  });

  it("switching to Decisions asks for the records, opens the newest, and links superseded records both ways", () => {
    const { props, rerender } = panel();
    fireEvent.click(screen.getByRole("tab", { name: "Decisions" }));
    expect(props.onListRecords).toHaveBeenCalledTimes(1);
    expect(props.onOpenRecord).toHaveBeenLastCalledWith("0003");
    expect(screen.getAllByText("superseded").length).toBeGreaterThan(0);
    rerender(
      <AppHotkeysRoot>
        <HistoryPanel {...props} record={{ id: "0003", md: "# 0003. settings\n\n- **Status:** Approved", mockupUrl: "about:blank" }} />
      </AppHotkeysRoot>,
    );
    expect(screen.getByTitle("Mockup of 0003. settings")).toBeTruthy();
    expect(screen.getByText("Replaces")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "0002" }));
    expect(props.onOpenRecord).toHaveBeenLastCalledWith("0002");
    expect(screen.getByText("Replaced by")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter decision records"), { target: { value: "nothing-here" } });
    expect(screen.getByText(/No record matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Sessions" }));
    expect(screen.getByLabelText("Search sessions")).toBeTruthy();
  });

  it("says when the repository has no records", () => {
    panel({ records: { root: "/r", list: [] } });
    fireEvent.click(screen.getByRole("tab", { name: "Decisions" }));
    expect(screen.getByText(/No decision records in this repository yet/)).toBeTruthy();
  });

  it("the chip says which record Save to repo supersedes", () => {
    render(<ContractChip contract={{ screen: "a.html", state: "approved", rows: 1, open: 0, supersedes: "0003" }} onSave={() => {}} />);
    expect(screen.getByText("· supersedes 0003")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save to repo" }).title).toContain("superseding 0003");
  });
});
