import { useSyncExternalStore } from "react";
import { A2uiSurface, MarkdownComponentContext } from "@a2ui/react";
import { useAppHotkeys } from "@tanstack/react-hotkeys";
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import type { SurfaceCard } from "../../shared/protocol";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { Kbd } from "../chrome/Hotkeys";
import type { SurfaceStore } from "../surfaces/surface-store";

type Props = {
  store: SurfaceStore;
  /** Open surfaces, oldest first. */
  surfaces: SurfaceCard[];
  /** The surface in view; the newest when it is not open. */
  current: string | null;
  onPick: (id: string) => void;
  /** Drops the surface on the server and in every tab; Claude is not told. */
  onClose: (id: string) => void;
  /** Leaves the surfaces for the screen (or the empty pane). */
  onExit: () => void;
  exitLabel: string;
  /** The last action that reached Claude, per surface: the pane says so until the surface changes. */
  sent: Record<string, number>;
  disabled: boolean;
  onMaximize?: () => void;
  maximized?: boolean;
};

const Markdown = ({ markdown }: { markdown: string }) => <ChatMarkdown source={markdown} />;

/**
 * The surfaces pane (experimental): A2UI surfaces Claude showed with show_surface, rendered with
 * vc's catalog in the app itself, not in a frame. One tab per surface; a Button sends its action.
 */
export function SurfacePane({ store, surfaces, current, onPick, onClose, onExit, exitLabel, sent, disabled, onMaximize, maximized }: Props) {
  useSyncExternalStore(store.subscribe, store.snapshot);
  const hotkeys = useAppHotkeys();
  const card = surfaces.find((s) => s.id === current) ?? surfaces[surfaces.length - 1] ?? null;
  const model = card ? store.surface(card.id) : undefined;
  return (
    <div className="pane surfaces">
      <div className="pane-h">
        {surfaces.length ? (
          // One tab per surface, one tab stop; the arrow keys move between them and open the surface.
          <Tabs className="sf-tabs-root" value={card?.id ?? null} onValueChange={(next) => next && onPick(next)}>
            <TabsList className="row sf-tabs" aria-label="Surfaces">
              {surfaces.map((s) => (
                <TabsTab key={s.id} value={s.id} className={(state) => (state.selected ? "mode-on" : "mode-off")} title={s.id}>
                  {s.title}
                </TabsTab>
              ))}
            </TabsList>
          </Tabs>
        ) : (
          <span className="row sf-tabs">
            <span className="pane-file">Surfaces</span>
          </span>
        )}
        <span className="row pane-actions" style={{ alignItems: "center", gap: 10 }}>
          <span className="sf-badge" title="A2UI surfaces are an experiment in this build">Experimental</span>
          {card && (
            <button className="mode-off" title="Close this surface; Claude is not told" onClick={() => onClose(card.id)}>
              × Close surface
            </button>
          )}
          {onMaximize && (
            <button className={maximized ? "mode-on" : "mode-off"} aria-pressed={Boolean(maximized)} onClick={onMaximize}>
              {maximized ? "⤡ Restore" : "⤢ Maximize"}
              <Kbd hotkey={hotkeys["layout.maximize"]} />
            </button>
          )}
          <button className="mode-off" onClick={onExit}>
            {exitLabel}
          </button>
        </span>
      </div>
      {card && model ? (
        <div className="sf-body" inert={disabled}>
          <MarkdownComponentContext.Provider value={Markdown}>
            <A2uiSurface key={`${card.id}:${store.generation(card.id)}`} surface={model} />
          </MarkdownComponentContext.Provider>
        </div>
      ) : (
        <div className="pane-empty">{card ? "This surface could not be drawn; Claude can show it again." : "Surfaces Claude shows appear here."}</div>
      )}
      {card && sent[card.id] !== undefined && sent[card.id] === card.rev && <div className="sf-sent" role="status">Sent to Claude.</div>}
    </div>
  );
}
