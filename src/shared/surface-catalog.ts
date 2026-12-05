// vc's A2UI catalog: the A2UI basic catalog plus vc's own components, as a catalog document.
// Plain data, so the server (validation) and the web app (rendering) load the same definitions.

/** The catalog id a surface names in createSurface. Not a URL: vc fetches no catalog. */
export const VC_CATALOG_ID = "vc.local:catalog/v1";

const DynamicString = { $ref: "common_types.json#/$defs/DynamicString" };

/**
 * vc's own components, as a v1.0 catalog document. `Catalog.fromJson` turns it into component APIs;
 * the server and the web app each add them to the basic catalog under VC_CATALOG_ID.
 */
export const VC_COMPONENTS_DOC = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  catalogId: VC_CATALOG_ID,
  protocolVersion: "1.0",
  components: {
    Rank: {
      type: "object",
      description: "A list the user puts in order. value is the order, as a string list bound to the data model.",
      properties: {
        component: { const: "Rank" },
        label: { ...DynamicString, description: "What the order is for." },
        options: {
          type: "array",
          description: "The items, each with a stable value and the text shown.",
          items: {
            type: "object",
            properties: { label: DynamicString, value: { type: "string" } },
            required: ["label", "value"],
            additionalProperties: false,
          },
        },
        value: { $ref: "common_types.json#/$defs/DynamicStringList", description: "The order, as option values, first first." },
      },
      required: ["component", "options", "value"],
    },
    Recommendation: {
      type: "object",
      description: "Claude's recommendation for the choice on the surface: which option, why and what it costs, and how sure.",
      properties: {
        component: { const: "Recommendation" },
        title: { ...DynamicString, description: "The option recommended, e.g. \"B: one column\"." },
        reason: { ...DynamicString, description: "Why, in two or three sentences, and what it costs." },
        confidence: { type: "string", enum: ["high", "medium", "low"] },
      },
      required: ["component", "title", "reason", "confidence"],
    },
  },
} as const;
