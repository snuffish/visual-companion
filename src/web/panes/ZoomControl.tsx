/** Zoom steps for a pane's frame; 1 is the screen at its own size. */
export const ZOOMS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2] as const;

const step = (zoom: number, dir: 1 | -1) => {
  const at = ZOOMS.findIndex((z) => z === zoom);
  return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (at < 0 ? ZOOMS.indexOf(1) : at) + dir))];
};

/** The frame's zoom: − and + step through ZOOMS, the percentage goes back to 100%. Only the pane's view
 * changes; the frame is told nothing, so Claude does not hear of it. */
export function ZoomControl({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  return (
    <span className="row view-zoom" role="group" aria-label="Zoom">
      <button className="mode-off" title="Zoom out" aria-label="Zoom out" disabled={zoom <= ZOOMS[0]} onClick={() => onZoom(step(zoom, -1))}>
        −
      </button>
      <button className={zoom === 1 ? "mode-off" : "mode-on"} title="Back to 100%" onClick={() => onZoom(1)}>
        {Math.round(zoom * 100)}%
      </button>
      <button className="mode-off" title="Zoom in" aria-label="Zoom in" disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => onZoom(step(zoom, 1))}>
        +
      </button>
    </span>
  );
}
