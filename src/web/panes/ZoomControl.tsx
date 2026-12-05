import { SegmentedControl, SegmentedControlItem } from "@ui-sdk/react/segmented-control";
import { ToolbarButton, ToolbarGroup } from "@ui-sdk/react/toolbar";
import { VIEWPORTS } from "../../shared/frame-protocol";

/** Zoom steps for a pane's frame; 1 is the screen at its own size. */
export const ZOOMS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2] as const;

const step = (zoom: number, dir: 1 | -1) => {
  const at = ZOOMS.findIndex((z) => z === zoom);
  return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (at < 0 ? ZOOMS.indexOf(1) : at) + dir))];
};

/**
 * The frame's zoom: − and + step through ZOOMS, the percentage goes back to 100%. Only the pane's view
 * changes; the frame is told nothing, so Claude does not hear of it. Goes inside a Toolbar: the three
 * buttons are one group there, one tab stop with the arrow keys between them.
 */
export function ZoomControl({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  const pct = Math.round(zoom * 100);
  return (
    <ToolbarGroup className="row view-zoom" aria-label="Zoom">
      <ToolbarButton className="mode-off" title="Zoom out" aria-label="Zoom out" disabled={zoom <= ZOOMS[0]} focusableWhenDisabled={false} onClick={() => onZoom(step(zoom, -1))}>
        −
      </ToolbarButton>
      <ToolbarButton className={zoom === 1 ? "mode-off" : "mode-on"} title="Back to 100%" aria-label={`Reset zoom (now ${pct}%)`} onClick={() => onZoom(1)}>
        {pct}%
      </ToolbarButton>
      <ToolbarButton className="mode-off" title="Zoom in" aria-label="Zoom in" disabled={zoom >= ZOOMS[ZOOMS.length - 1]} focusableWhenDisabled={false} onClick={() => onZoom(step(zoom, 1))}>
        +
      </ToolbarButton>
    </ToolbarGroup>
  );
}

/** Fit, 360, 768, 1280: the frame's width, as one segmented control (one tab stop, arrows between the widths). */
export function ViewWidths({ width, onWidth, what }: { width: number | null; onWidth: (w: number | null) => void; what: string }) {
  return (
    <SegmentedControl
      className="view-widths"
      aria-label="Viewport width"
      value={String(width)}
      onValueChange={(next) => {
        const w = VIEWPORTS.find((v) => String(v) === next);
        if (w !== undefined) onWidth(w);
      }}
    >
      {VIEWPORTS.map((w) => (
        <SegmentedControlItem key={String(w)} value={String(w)} className={width === w ? "mode-on" : "mode-off"} title={w ? `Show the ${what} ${w} px wide` : `Fit the ${what} to the pane`}>
          {w ? `${w}` : "Fit"}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
