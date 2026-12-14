import { cssEscape } from "../shared/css-escape";
import { MAX_LABEL, MAX_VALUE } from "../shared/limits";
import { isRecord, strings, type RuntimeCtx } from "./dom";
import { lowestConfidence, type Confidence } from "../shared/result-fields";

export type InputsHandle = {
  choices: () => string[];
  recommended: () => string[];
  /** The lowest `data-confidence` on a recommendation (on `.recommended` or its `[data-choice]`). */
  confidence: () => Confidence | undefined;
  fields: () => Record<string, string>;
  ranks: () => Record<string, string[]>;
  sliders: () => Record<string, number>;
  scores: () => Record<string, Record<string, number>> | undefined;
  mix: (picked: string[]) => Record<string, string> | undefined;
  rankTouched: () => boolean;
  /** Handles clicks that run in every mode (rating buttons, mix buttons); returns true if handled. */
  handlePriorityClick: (target: Element, e: Event) => boolean;
  /** Handles a choice click when neither draw nor comment mode is active. */
  handleChoiceClick: (target: Element) => void;
  apply: (raw: Record<string, unknown>) => void;
};

export function installInputs(ctx: RuntimeCtx): InputsHandle {
  const { doc, win, root, post, report } = ctx;
  let rankTouched = false;

  const choices = () => Array.from(root.querySelectorAll(".selected[data-choice]")).map((el) => (el as HTMLElement).dataset.choice!);

  // ---- Scoring matrix: an options container with data-criteria gets a 1..N rating row per criterion on each option.
  /** Choice value → criterion → score. */
  const scored = new Map<string, Map<string, number>>();
  type ScoreRow = { choice: string; criterion: string; buttons: HTMLButtonElement[] };
  const scoreRows: ScoreRow[] = [];
  const totals = new Map<string, HTMLElement>();
  const criteriaOf = (container: Element) =>
    [...new Set((container.getAttribute("data-criteria") ?? "").split(",").map((c) => c.trim()).filter(Boolean))].slice(0, 8);
  for (const container of Array.from(root.querySelectorAll<HTMLElement>("[data-criteria]"))) {
    const criteria = criteriaOf(container);
    const scale = Math.min(10, Math.max(2, Number(container.getAttribute("data-scale")) || 5));
    if (!criteria.length) continue;
    for (const option of Array.from(container.querySelectorAll<HTMLElement>("[data-choice]"))) {
      if (option.closest("[data-criteria]") !== container) continue;
      const choice = option.dataset.choice!;
      const grid = doc.createElement("div");
      grid.className = "vc-scores";
      for (const criterion of criteria) {
        const row = doc.createElement("div");
        row.className = "vc-score-row";
        row.setAttribute("role", "radiogroup");
        row.setAttribute("aria-label", `${criterion} for ${choice}`);
        const name = doc.createElement("span");
        name.className = "vc-score-name";
        name.textContent = criterion;
        row.appendChild(name);
        const buttons: HTMLButtonElement[] = [];
        for (let n = 1; n <= scale; n++) {
          const b = doc.createElement("button");
          b.type = "button";
          b.className = "vc-score";
          b.textContent = String(n);
          b.setAttribute("role", "radio");
          b.dataset.vcScore = String(n);
          buttons.push(b);
          row.appendChild(b);
        }
        grid.appendChild(row);
        scoreRows.push({ choice, criterion, buttons });
      }
      const total = doc.createElement("div");
      total.className = "vc-score-total";
      grid.appendChild(total);
      totals.set(choice, total);
      option.appendChild(grid);
    }
  }
  const showScores = () => {
    for (const r of scoreRows) {
      const v = scored.get(r.choice)?.get(r.criterion) ?? 0;
      r.buttons.forEach((b, i) => {
        b.setAttribute("aria-checked", String(i + 1 === v));
        b.classList.toggle("vc-on", i < v);
      });
    }
    for (const [choice, el] of totals) {
      const s = scored.get(choice);
      const sum = s ? [...s.values()].reduce((a, b) => a + b, 0) : 0;
      el.textContent = s?.size ? `Total ${sum}` : "";
    }
  };
  showScores();
  const scores = (): Record<string, Record<string, number>> | undefined => {
    const out = Object.fromEntries([...scored].filter(([, m]) => m.size).map(([c, m]) => [c, Object.fromEntries(m)]));
    return Object.keys(out).length ? out : undefined;
  };
  const scoreClick = (target: Element): boolean => {
    const b = target.closest<HTMLButtonElement>(".vc-score");
    const row = b && scoreRows.find((r) => r.buttons.includes(b));
    if (!b || !row) return false;
    const n = Number(b.dataset.vcScore);
    const m = scored.get(row.choice) ?? new Map<string, number>();
    // Clicking the score already set clears it.
    if (m.get(row.criterion) === n) m.delete(row.criterion);
    else m.set(row.criterion, n);
    scored.set(row.choice, m);
    showScores();
    post({ vc: "screen", type: "event", event: { type: "score", choice: row.choice, criterion: row.criterion, score: m.get(row.criterion) ?? null } });
    report();
    return true;
  };

  // ---- Mix and match: an option's [data-part] can be taken into the pick from another option.
  /** Part name → the choice value whose version of the part the user took. */
  const mixed = new Map<string, string>();
  const partOf = (el: Element) => {
    const part = el.closest<HTMLElement>("[data-part]");
    const choice = part?.closest<HTMLElement>("[data-choice]");
    return part && choice && root.contains(choice) ? { part: part.dataset.part!, choice: choice.dataset.choice! } : null;
  };
  /** Parts the user can mix: a name used in at least two options. */
  const mixable = (() => {
    const seen = new Map<string, Set<string>>();
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-choice] [data-part]"))) {
      const at = partOf(el);
      if (at?.part) (seen.get(at.part) ?? seen.set(at.part, new Set()).get(at.part)!).add(at.choice);
    }
    return new Set([...seen].filter(([, c]) => c.size > 1).map(([p]) => p));
  })();
  const partButtons: { button: HTMLButtonElement; el: HTMLElement; part: string; choice: string }[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-choice] [data-part]"))) {
    const at = partOf(el);
    if (!at || !mixable.has(at.part)) continue;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "vc-part-use";
    // An attribute, not a vc- class: selectorFor skips vc- classed elements as the runtime's own.
    el.setAttribute("data-vc-mixable", "");
    el.appendChild(button);
    partButtons.push({ button, el, ...at });
  }
  const showMix = () => {
    for (const b of partButtons) {
      const on = mixed.get(b.part) === b.choice;
      b.button.textContent = on ? `✓ ${b.part} from here` : `Use this ${b.part}`;
      b.button.setAttribute("aria-pressed", String(on));
      b.button.title = on ? `Your pick takes its ${b.part} from this option; click to undo` : `Take this ${b.part} into your pick, whichever option you picked`;
      b.el.toggleAttribute("data-vc-mixed", on);
    }
  };
  showMix();
  /** Mixed parts, less any taken from the option that is picked anyway. */
  const mix = (picked: string[]): Record<string, string> | undefined => {
    const out = Object.fromEntries([...mixed].filter(([, c]) => !(picked.length === 1 && picked[0] === c)));
    return Object.keys(out).length ? out : undefined;
  };

  const fields = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input[name], select[name], textarea[name]"))) {
      if (el instanceof win.HTMLInputElement) {
        if (el.type === "range") continue;
        if (el.type === "radio") {
          if (el.checked) out[el.name] = el.value;
          else if (!(el.name in out)) out[el.name] = "";
          continue;
        }
        if (el.type === "checkbox") {
          out[el.name] = String(el.checked);
          continue;
        }
      }
      out[el.name] = el.value.slice(0, MAX_VALUE);
    }
    return out;
  };

  const rankItems = (list: Element) => Array.from(list.children).filter((c) => !c.classList.contains("vc-pin"));
  // The server refuses a rank item over MAX_LABEL: a long item's text is cut to it (data-item names it in full).
  const rankLabel = (item: Element) => ((item as HTMLElement).dataset.item ?? item.querySelector(".vc-rank-label")?.textContent?.trim() ?? item.textContent?.trim() ?? "").slice(0, MAX_LABEL);
  const ranks = (): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const l of Array.from(root.querySelectorAll<HTMLElement>("[data-rank]"))) out[l.dataset.rank!] = rankItems(l).map(rankLabel);
    return out;
  };

  const sliders = (): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('input[type="range"][name]'))) out[el.name] = Number(el.value);
    return out;
  };

  /** Options whose title carries the recommendation tag (the tag choiceTitle strips from the title). */
  const recommended = () => [
    ...new Set(Array.from(root.querySelectorAll<HTMLElement>("[data-choice]")).filter((el) => el.querySelector(".recommended")).map((el) => el.dataset.choice!)),
  ];

  const confidence = () =>
    lowestConfidence(
      Array.from(root.querySelectorAll<HTMLElement>("[data-choice]")).flatMap((el) => {
        const tag = el.querySelector<HTMLElement>(".recommended");
        return tag ? [tag.dataset.confidence ?? el.dataset.confidence] : [];
      }),
    );

  // ---- Choices (helper.js toggleSelect, by delegation: CSP blocks inline onclick)
  const select = (el: HTMLElement) => {
    const container = el.parentElement?.closest("[data-multiselect], .options, .cards");
    const multi = container?.hasAttribute("data-multiselect") ?? false;
    if (multi) el.classList.toggle("selected");
    else {
      const scope = container ?? root;
      for (const o of Array.from(scope.querySelectorAll(".selected[data-choice]"))) if (o !== el) o.classList.remove("selected");
      el.classList.add("selected");
    }
    post({ vc: "screen", type: "event", event: { type: "click", choice: el.dataset.choice!, text: (el.textContent ?? "").trim().slice(0, 200) } });
    report();
  };

  // ---- Live CSS variables: screens have no scripts, so sliders and ranks drive the mockup through CSS.
  const cssName = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  const setVar = (name: string, value: string) => doc.documentElement.style.setProperty(`--${cssName(name)}`, value);

  // ---- Ranks: handles, numbers, drag and Alt+Arrow keys; --rank-<list>-<item> = position from 1
  const renumber = (l: Element) =>
    rankItems(l).forEach((item, i) => {
      const n = item.querySelector(".vc-rank-n");
      if (n) n.textContent = String(i + 1);
      setVar(`rank-${(l as HTMLElement).dataset.rank ?? ""}-${rankLabel(item)}`, String(i + 1));
    });
  for (const l of Array.from(root.querySelectorAll<HTMLElement>("[data-rank]"))) {
    for (const item of rankItems(l) as HTMLElement[]) {
      if (!item.dataset.item) item.dataset.item = (item.textContent ?? "").trim();
      const label = doc.createElement("span");
      label.className = "vc-rank-label";
      while (item.firstChild) label.appendChild(item.firstChild);
      const handle = doc.createElement("span");
      handle.className = "vc-handle";
      handle.textContent = "⋮⋮";
      const n = doc.createElement("span");
      n.className = "vc-rank-n";
      item.append(handle, n, label);
      item.draggable = true;
      item.tabIndex = 0;
      item.setAttribute("aria-roledescription", "sortable item");
    }
    renumber(l);
    let dragging: HTMLElement | null = null;
    l.addEventListener("dragstart", (e) => {
      dragging = (e.target as HTMLElement).closest("[data-rank] > *");
      dragging?.classList.add("vc-dragging");
    });
    l.addEventListener("dragover", (e) => {
      if (!dragging) return;
      e.preventDefault();
      const over = (e.target as HTMLElement).closest("[data-rank] > *");
      if (!over || over === dragging || over.parentElement !== l) return;
      const after = (e as DragEvent).clientY > over.getBoundingClientRect().top + over.getBoundingClientRect().height / 2;
      l.insertBefore(dragging, after ? over.nextSibling : over);
      renumber(l);
    });
    l.addEventListener("dragend", () => {
      dragging?.classList.remove("vc-dragging");
      dragging = null;
      rankTouched = true;
      report();
    });
    l.addEventListener("keydown", (e) => {
      const item = (e.target as HTMLElement).closest("[data-rank] > *") as HTMLElement | null;
      if (!item || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      const sib = e.key === "ArrowUp" ? item.previousElementSibling : item.nextElementSibling?.nextElementSibling ?? null;
      if (e.key === "ArrowUp" && !sib) return;
      l.insertBefore(item, sib);
      item.focus();
      renumber(l);
      rankTouched = true;
      report();
    });
  }

  // ---- Text fields: the server refuses a value over MAX_VALUE, so the field stops the typing there.
  for (const el of Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea[name], input[name]:not([type=range]):not([type=radio]):not([type=checkbox])"))) {
    if (el.maxLength < 0 || el.maxLength > MAX_VALUE) el.maxLength = MAX_VALUE;
  }

  // ---- Sliders: live value next to the track
  for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('input[type="range"][name]'))) {
    let out = root.querySelector<HTMLElement>(`[data-value-for="${cssEscape(el.name)}"]`);
    if (!out) {
      out = doc.createElement("span");
      out.className = "vc-slider-value";
      el.insertAdjacentElement("afterend", out);
    }
    // --<name> carries the unit (370px), --<name>-n the bare number for calc().
    const show = () => {
      out!.textContent = `${el.value}${el.dataset.unit ? " " + el.dataset.unit : ""}`;
      setVar(el.name, `${el.value}${el.dataset.unit ?? ""}`);
      setVar(`${el.name}-n`, el.value);
    };
    show();
    el.addEventListener("input", show);
    el.addEventListener("change", report);
  }

  const handlePriorityClick = (target: Element, e: Event): boolean => {
    if (target.closest(".vc-score")) {
      // A rating never picks the option it sits in, in any mode.
      e.preventDefault();
      e.stopPropagation();
      scoreClick(target);
      return true;
    }
    const use = partButtons.find((b) => b.button === target.closest(".vc-part-use"));
    if (use) {
      e.preventDefault();
      e.stopPropagation();
      if (mixed.get(use.part) === use.choice) mixed.delete(use.part);
      else mixed.set(use.part, use.choice);
      showMix();
      post({ vc: "screen", type: "event", event: { type: "mix", part: use.part, choice: mixed.get(use.part) ?? null } });
      report();
      return true;
    }
    return false;
  };

  const handleChoiceClick = (target: Element): void => {
    const choice = target.closest<HTMLElement>("[data-choice]");
    if (choice && root.contains(choice)) select(choice);
  };

  const apply = (raw: Record<string, unknown>): void => {
    const picked = new Set(strings(raw.choices));
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-choice]"))) el.classList.toggle("selected", picked.has(el.dataset.choice!));

    const f = isRecord(raw.fields) ? raw.fields : {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input[name], select[name], textarea[name]"))) {
      const v = f[el.name];
      if (typeof v !== "string") continue;
      if (el instanceof win.HTMLInputElement) {
        if (el.type === "range") continue;
        if (el.type === "radio") {
          el.checked = el.value === v;
          continue;
        }
        if (el.type === "checkbox") {
          el.checked = v === "true";
          continue;
        }
      }
      el.value = v;
    }

    const r = isRecord(raw.ranks) ? raw.ranks : {};
    for (const l of Array.from(root.querySelectorAll<HTMLElement>("[data-rank]"))) {
      const order = strings(r[l.dataset.rank!]);
      if (!order.length) continue;
      const items = rankItems(l);
      const before = items.map(rankLabel).join("\n");
      const at = (item: Element) => {
        const i = order.indexOf(rankLabel(item));
        return i < 0 ? order.length : i;
      };
      // Items the saved order does not name keep their place after the named ones.
      const sorted = items.map((item, i) => ({ item, i })).sort((a, b) => at(a.item) - at(b.item) || a.i - b.i);
      for (const { item } of sorted) l.appendChild(item);
      renumber(l);
      if (rankItems(l).map(rankLabel).join("\n") !== before) rankTouched = true;
    }

    const sl = isRecord(raw.sliders) ? raw.sliders : {};
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('input[type="range"][name]'))) {
      const v = sl[el.name];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      el.value = String(v);
      // Updates the value label and the CSS variables, as dragging does.
      el.dispatchEvent(new win.Event("input"));
    }

    scored.clear();
    const sr = isRecord(raw.scores) ? raw.scores : {};
    for (const [choice, row] of Object.entries(sr)) {
      if (!isRecord(row)) continue;
      for (const [criterion, v] of Object.entries(row)) {
        const rowSpec = scoreRows.find((x) => x.choice === choice && x.criterion === criterion);
        if (!rowSpec || typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > rowSpec.buttons.length) continue;
        (scored.get(choice) ?? scored.set(choice, new Map()).get(choice)!).set(criterion, v);
      }
    }
    showScores();

    mixed.clear();
    const mx = isRecord(raw.mix) ? raw.mix : {};
    for (const [part, choice] of Object.entries(mx)) {
      if (typeof choice === "string" && partButtons.some((b) => b.part === part && b.choice === choice)) mixed.set(part, choice);
    }
    showMix();
  };

  return {
    choices,
    recommended,
    confidence,
    fields,
    ranks,
    sliders,
    scores,
    mix,
    rankTouched: () => rankTouched,
    handlePriorityClick,
    handleChoiceClick,
    apply,
  };
}
