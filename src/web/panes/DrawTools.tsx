import type { Hotkey } from "@tanstack/react-hotkeys";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import type { ReactNode } from "react";
import type { DrawTool } from "../../shared/frame-protocol";
import { Kbd } from "../chrome/Hotkeys";

export type DrawToolSpec = {
  tool: DrawTool;
  label: string;
  /** The key the frame handles for this tool, shown on the button (the frame owns the key, not the app). */
  key: Hotkey;
  title?: string;
};

/**
 * The drawing tools (box, pen, arrow) of the Screen, Live and Compare panes: one radio group, so Tab
 * stops once and the arrow keys move between the tools and pick them. `children` follow the tools in
 * the same row (a hint, like "Z undo").
 */
export function DrawTools({ tools, value, onPick, children }: { tools: DrawToolSpec[]; value: DrawTool; onPick: (tool: DrawTool) => void; children?: ReactNode }) {
  return (
    <span className="row draw-tools">
      <RadioGroup className="row draw-radios" aria-label="Drawing tool" value={value} onValueChange={(next) => next && onPick(next as DrawTool)}>
        {tools.map((t) => (
          <Radio key={t.tool} value={t.tool} className={value === t.tool ? "mode-on" : "mode-off"} title={t.title}>
            {t.label}
            <Kbd hotkey={t.key} />
          </Radio>
        ))}
      </RadioGroup>
      {children}
    </span>
  );
}
