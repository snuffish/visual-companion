// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecordSummary, SkillRecordSummary } from "../../../src/shared/protocol";
import "../setup-ui-sdk";
import { filterRecords, filterSkillRecords, withoutTitle } from "../../../src/web/panes/DecisionsTab";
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

  it("lists this session's skill records under the repository's, filters and opens them", () => {
    const skills: SkillRecordSummary[] = [
      { id: "skill:triage/42", skill: "triage", slug: "42", file: "triage-42.md", saved: "2026-12-04T10:20:00.000Z" },
      { id: "skill:explain/server", skill: "explain", slug: "server", file: "explain-server.md", saved: "2026-12-04T09:00:00.000Z" },
    ];
    expect(filterSkillRecords(skills, "triage").map((x) => x.id)).toEqual(["skill:triage/42"]);
    expect(filterSkillRecords(skills, "SERVER").map((x) => x.id)).toEqual(["skill:explain/server"]);
    expect(reduce(initialState, { type: "records", root: "/r", records: [], skillRecords: skills }).records?.skills).toEqual(skills);
    expect(reduce(initialState, { type: "records", root: "/r", records: [] }).records?.skills).toEqual([]);
    const { props, rerender } = panel({ records: { root: "/r", list: [], skills } });
    fireEvent.click(screen.getByRole("tab", { name: "Decisions" }));
    // No repository record: the newest skill record opens on its own.
    expect(props.onOpenRecord).toHaveBeenLastCalledWith("skill:triage/42");
    expect(screen.getByText("Skill records in this session")).toBeTruthy();
    rerender(
      <AppHotkeysRoot>
        <HistoryPanel {...props} record={{ id: "skill:triage/42", md: "# Triage 42\n\n- **t1** posted", mockupUrl: null }} />
      </AppHotkeysRoot>,
    );
    expect(screen.getByText(/a session note, not in the repository/)).toBeTruthy();
    expect(screen.getByText("Triage 42")).toBeTruthy();
    fireEvent.click(screen.getByText("explain-server.md"));
    expect(props.onOpenRecord).toHaveBeenLastCalledWith("skill:explain/server");
    fireEvent.change(screen.getByLabelText("Filter decision records"), { target: { value: "triage" } });
    expect(document.querySelector('.history-item[data-record-id="skill:explain/server"]')).toBeNull();
    expect(document.querySelector('.history-item[data-record-id="skill:triage/42"]')).toBeTruthy();
  });

  it("Escape clears a typed filter first, the dialog stays open; a second Escape closes it", async () => {
    const { props } = panel();
    fireEvent.click(screen.getByRole("tab", { name: "Decisions" }));
    const filter = screen.getByLabelText("Filter decision records") as HTMLInputElement;
    fireEvent.change(filter, { target: { value: "toolbar" } });
    fireEvent.keyDown(filter, { key: "Escape", code: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "History" })).toBeTruthy();
    expect(filter.value).toBe("");
    fireEvent.keyDown(filter, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  });

  it("the tabs move with the arrow keys, and the tab list keeps focus", () => {
    const { props } = panel();
    const sessions = screen.getByRole("tab", { name: "Sessions" });
    sessions.focus();
    fireEvent.keyDown(sessions, { key: "ArrowRight", code: "ArrowRight" });
    const decisions = screen.getByRole("tab", { name: "Decisions" });
    expect(decisions.getAttribute("aria-selected")).toBe("true");
    expect(props.onListRecords).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(decisions);
    // The page's "/" still reaches the new body after the swap.
    fireEvent.keyDown(document.body, { key: "/", code: "Slash" });
    expect(document.activeElement).toBe(screen.getByLabelText("Filter decision records"));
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
