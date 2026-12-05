import { Catalog, type ComponentApi } from "@a2ui/web_core";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { createComponentImplementation } from "@a2ui/react";

type ReactComponentImplementation = ReturnType<typeof createComponentImplementation>;
import { VC_CATALOG_ID, VC_COMPONENTS_DOC } from "../../shared/surface-catalog";

/** The JSON-defined APIs of vc's own components (src/shared/surface-catalog.ts), by name. */
const own = Catalog.fromJson(structuredClone(VC_COMPONENTS_DOC) as Record<string, unknown>);
const api = (name: string): ComponentApi => {
  const c = own.components.get(name);
  if (!c) throw new Error(`vc catalog has no ${name}`);
  return c as ComponentApi;
};

type Option = { label?: string; value: string };

/** Rank: the items in the bound order, each with ↑ and ↓; writes the new order back to the data model. */
export const Rank = createComponentImplementation(api("Rank"), ({ props }) => {
  const p = props as unknown as { label?: string; options?: Option[]; value?: string[]; setValue?: (v: string[]) => void };
  const options = p.options ?? [];
  const known = new Set(options.map((o) => o.value));
  // The bound order first (values the options know), then any option it leaves out.
  const order = [...(p.value ?? []).filter((v) => known.has(v)), ...options.map((o) => o.value).filter((v) => !(p.value ?? []).includes(v))];
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j]!, next[i]!];
    p.setValue?.(next);
  };
  return (
    <div className="sf-rank">
      {p.label && <div className="sf-label">{p.label}</div>}
      <ol>
        {order.map((v, i) => (
          <li key={v}>
            <span className="sf-rank-n">{i + 1}</span>
            <span className="sf-rank-label">{labelOf(v)}</span>
            <button type="button" aria-label={`Move ${labelOf(v)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
              ↑
            </button>
            <button type="button" aria-label={`Move ${labelOf(v)} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
              ↓
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
});

/** Recommendation: vc's recommendation box, with how sure Claude is. */
export const Recommendation = createComponentImplementation(api("Recommendation"), ({ props }) => {
  const p = props as unknown as { title?: string; reason?: string; confidence?: "high" | "medium" | "low" };
  return (
    <div className="sf-recommend" data-confidence={p.confidence}>
      <b>My recommendation: {p.title}.</b> {p.reason}
      {p.confidence && <span className="sf-confidence">{p.confidence} confidence</span>}
    </div>
  );
});

/** vc's catalog for rendering: the basic catalog's components and functions, plus Rank and Recommendation. */
export function vcCatalog(): Catalog<ComponentApi> {
  const extra: ReactComponentImplementation[] = [Rank, Recommendation];
  return basicCatalog.derive({ catalogId: VC_CATALOG_ID, components: [...basicCatalog.components.keys(), ...(extra as unknown as ComponentApi[])] }) as Catalog<ComponentApi>;
}
