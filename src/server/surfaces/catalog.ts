import { Catalog, MessageProcessor, STRICT_VALIDATION, type ComponentApi } from "@a2ui/web_core";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { VC_CATALOG_ID, VC_COMPONENTS_DOC } from "../../shared/surface-catalog.js";

/**
 * vc's catalog for validation: the basic catalog's components and functions plus vc's own, schema
 * only. The web app builds the same catalog with its React implementations (src/web/surfaces).
 */
export function vcCatalog(): Catalog<ComponentApi> {
  const own = Catalog.fromJson(structuredClone(VC_COMPONENTS_DOC) as Record<string, unknown>);
  return basicCatalog.derive({ catalogId: VC_CATALOG_ID, components: [...basicCatalog.components.keys(), ...own.components.values()] }) as Catalog<ComponentApi>;
}

let catalog: Catalog<ComponentApi> | null = null;

/**
 * Applies `prior` and then `next` to a fresh processor under strict validation (unknown components,
 * bad properties, dangling or orphan children, a missing root). Returns the problems `next` has, as
 * one line each; empty when the renderer would take it. `prior` is what the surfaces already got.
 */
export function checkMessages(prior: readonly unknown[], next: readonly unknown[]): string[] {
  catalog ??= vcCatalog();
  const p = new MessageProcessor([catalog], undefined, { validationConfig: STRICT_VALIDATION });
  try {
    const before = p.processMessagesWithErrors(prior);
    if (before.length) return [`vc could not replay this surface's earlier messages: ${describe(before[0])}`];
    return p.processMessagesWithErrors(next).map(describe);
  } finally {
    p.dispose();
  }
}

function describe(e: unknown): string {
  const err = (e as { error?: { code?: string; path?: string; message?: string } }).error ?? {};
  return [err.code, err.path, err.message].filter(Boolean).join(" ");
}
