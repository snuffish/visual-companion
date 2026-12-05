// E2 spike, S4: the /vc:debug hypotheses card (tests/e2e/debug-screens.ts HYPOTHESES) as A2UI v1.0
// messages in vc's catalog (vc.local:catalog/v1). Same three hypotheses, the same recommendation,
// sliders and per-card verdicts and notes; Send is a Button whose context carries every card's values.

import { VC_CATALOG_ID } from "../../src/shared/surface-catalog.js";

const S = "debug_cart_total_hypotheses";

type Hyp = { k: number; cause: string; forIds: string; against: string; probe: string; likely: number; cost: number };

const HYPS: Hyp[] = [
  { k: 1, cause: "The loop in `total()` skips the last item.", forIds: "`e3` (0 for one item), `e5` (`i < items.length - 1`)", against: "none", probe: "`node -e` printing `total()` of one and of two items.", likely: 5, cost: 1 },
  { k: 2, cause: "A price arrives as a string, so the sum concatenates.", forIds: "`e1`", against: "`e3`: the result is 0, not a string", probe: "log `typeof items[i].price` in the loop (`// vc-debug`).", likely: 2, cost: 2 },
  { k: 3, cause: "The test fixture's quantities are wrong.", forIds: "none", against: "`e2`: the user saw it in the app too", probe: "read `cart.test.mjs` against the app's cart.", likely: 1, cost: 1 },
];

const card = (h: Hyp) => {
  const id = (s: string) => `h${h.k}_${s}`;
  return [
    { id: `h${h.k}`, component: "Card", child: id("col") },
    { id: id("col"), component: "Column", children: [id("cause"), id("ev"), id("sliders"), id("verdict"), id("note")] },
    { id: id("cause"), component: "Text", text: `**h${h.k}. ${h.cause}**` },
    { id: id("ev"), component: "Text", text: `**For:** ${h.forIds}  \n**Against:** ${h.against}  \n**Probe:** ${h.probe}` },
    { id: id("sliders"), component: "Row", children: [id("likely"), id("cost")] },
    { id: id("likely"), component: "Slider", label: "Likelihood", min: 1, max: 5, steps: 4, value: { "@path": `/h${h.k}/likelihood` } },
    { id: id("cost"), component: "Slider", label: "Test cost", min: 1, max: 5, steps: 4, value: { "@path": `/h${h.k}/cost` } },
    {
      id: id("verdict"),
      component: "ChoicePicker",
      label: "Verdict",
      variant: "mutuallyExclusive",
      displayStyle: "chips",
      options: [
        { label: "Probe", value: "probe" },
        { label: "Rule out", value: "ruleout" },
        { label: "Not sure", value: "unsure" },
      ],
      value: { "@path": `/h${h.k}/verdict` },
    },
    { id: id("note"), component: "TextField", label: "Note", value: { "@path": `/h${h.k}/note` } },
  ];
};

export const HYPOTHESES_A2UI = [
  { version: "1.0", createSurface: { surfaceId: S, catalogId: VC_CATALOG_ID } },
  {
    version: "1.0",
    updateComponents: {
      surfaceId: S,
      components: [
        { id: "root", component: "Column", children: ["rec", "sub", "h1", "h2", "h3", "send"] },
        { id: "rec", component: "Recommendation", title: "probe h1 first", reason: "The loop stops one item early (`e5`), and a one-item cart totals 0 (`e3`), which only h1 explains. One `node` run settles it.", confidence: "high" },
        { id: "sub", component: "Text", variant: "caption", text: "Pick per card, move the sliders where my estimate is off, add a note when you rule one out." },
        ...HYPS.flatMap(card),
        {
          id: "send",
          component: "Button",
          variant: "primary",
          child: "send_label",
          action: { event: { name: "submit", context: Object.fromEntries(HYPS.map((h) => [`h${h.k}`, { "@path": `/h${h.k}` }])) } },
        },
        { id: "send_label", component: "Text", text: "Send to Claude" },
      ],
    },
  },
  {
    version: "1.0",
    updateDataModel: {
      surfaceId: S,
      path: "/",
      value: Object.fromEntries(HYPS.map((h) => [`h${h.k}`, { likelihood: h.likely, cost: h.cost, verdict: [], note: "" }])),
    },
  },
];
