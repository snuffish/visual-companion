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
  toOriginal: false,
  copyId: null,
  handback: null,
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

  it("back to the original in the Claude app: names it, the copy and the hand-back message", () => {
    const ORIG = "11111111-2222-3333-4444-555555555555";
    const message = "The Visual Companion session is done. Read /a/handback.md and continue from it.";
    render(
      <HandoverPage
        handover={{
          ...base,
          sessionId: ORIG,
          command: `cd /r && claude --resume ${ORIG}`,
          toOriginal: true,
          originalId: null,
          copyId: ID,
          handback: { path: "/a/handback.md", message },
          returnTo: "desktop",
          appUrl: "claude://code/continue?session=local_11111111-2222-3333-4444-555555555555",
          openedApp: true,
        }}
      />,
    );
    expect(screen.getByRole("heading").textContent).toBe("Back to your session in the Claude app");
    expect(screen.getByText(/Your session \(11111111\) opened/)).toBeTruthy();
    expect(screen.getByText("Open in Claude app").getAttribute("href")).toBe("claude://code/continue?session=local_11111111-2222-3333-4444-555555555555");
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.getByText(/stays in session 99999999, a copy nobody continues/)).toBeTruthy();
    expect(screen.queryByText(/don't continue there/)).toBeNull();
  });

  it("back to the original terminal session: go back there, the command only if it was closed", () => {
    render(<HandoverPage handover={{ ...base, toOriginal: true, originalId: null, copyId: "22222222-2222-3333-4444-555555555555" }} />);
    expect(screen.getByRole("heading").textContent).toBe("Back to your terminal session");
    expect(screen.getByText(/Closed it\? Run:/)).toBeTruthy();
  });

  it("from the Claude app when the open failed: asks to open it", () => {
    render(<HandoverPage handover={{ ...base, returnTo: "desktop", openedApp: false }} />);
    expect(screen.getByText(/^Open the session in the Claude desktop app/)).toBeTruthy();
  });
});
