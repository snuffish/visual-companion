// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HandoverPage } from "../../../src/web/chrome/HandoverPage";
import type { Handover } from "../../../src/shared/protocol";
import "../setup-ui-sdk";

afterEach(cleanup);

const ID = "99999999-8888-7777-6666-555555555555";
const base: Handover = {
  command: `cd /r && claude --resume ${ID}`,
  cwd: "/r",
  sessionId: ID,
  resultPath: "/r/result.json",
  originalId: "11111111-2222-3333-4444-555555555555",
  returnTo: "cli",
  appUrl: `claude://resume?session=${ID}`,
  openedApp: false,
};

describe("web/HandoverPage", () => {
  it("from a terminal: the resume command only", () => {
    render(<HandoverPage handover={base} />);
    expect(screen.getByRole("heading").textContent).toBe("Continue in your terminal");
    expect(screen.getByText(base.command)).toBeTruthy();
    expect(screen.queryByText("Open in Claude app")).toBeNull();
    expect(screen.getByText(/original terminal session \(11111111\)/)).toBeTruthy();
  });

  it("from the Claude app: says it opened, links it again, and keeps the command as a fallback", () => {
    render(<HandoverPage handover={{ ...base, returnTo: "desktop", openedApp: true }} />);
    expect(screen.getByRole("heading").textContent).toBe("Continue in the Claude app");
    expect(screen.getByText(/opened in the Claude desktop app/)).toBeTruthy();
    expect(screen.getByText("Open in Claude app").getAttribute("href")).toBe(`claude://resume?session=${ID}`);
    expect(screen.getByText(base.command)).toBeTruthy();
    expect(screen.getByText(/original session \(11111111\)/)).toBeTruthy();
  });

  it("from the Claude app when the open failed: asks to open it", () => {
    render(<HandoverPage handover={{ ...base, returnTo: "desktop", openedApp: false }} />);
    expect(screen.getByText(/^Open the session in the Claude desktop app/)).toBeTruthy();
  });
});
