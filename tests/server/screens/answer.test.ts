import { describe, expect, it } from "vitest";
import { answerContent, composeAnswer, needsCrop, outcomeToolResult, toCliFiles, toMessage, type SentAnswer } from "../../../src/server/screens/answer.js";
import type { DrawingShape } from "../../../src/server/screens/drawings.js";

const shape = (over: Partial<DrawingShape> = {}): DrawingShape => ({ x: 90, y: 90, w: 70, h: 70, width: 800, note: "this", elements: ["#sq"], ...over });
const result = (drawings?: DrawingShape[]) => ({ choices: [], fields: {}, ranks: {}, sliders: {}, comments: [], message: "", ...(drawings ? { drawings } : {}) });
const sent = (over: Partial<SentAnswer> = {}): SentAnswer => ({ status: "sent", file: "a.html", result: result([shape()]), ...over });
const mark: DrawingShape = { kind: "mark", x: 0, y: 0, w: 20, h: 20, width: 800, note: "n", elements: ["#a"], strokes: [[[1, 1], [9, 9]]], arrows: [{ from: [1, 1], to: [19, 19], fromElement: "#a", toElement: "#b" }] };
const crops = async (_f: string, s: DrawingShape[]) => ({ shapes: s.map((d) => ({ drawing: { ...d, image: "/x/a-1.png" }, png: "QUJD" })) });

describe("server/screens/answer.ts", () => {
  it("the tool result: the JSON, then one image block per crop; a failure is named in the JSON", async () => {
    const ok = await outcomeToolResult(sent(), crops);
    expect(ok).toHaveLength(2);
    expect(JSON.parse((ok[0] as { text: string }).text).result.drawings[0].image).toBe("/x/a-1.png");
    expect(ok[1]).toEqual({ type: "image", data: "QUJD", mimeType: "image/png" });
    const bad = await outcomeToolResult(sent(), () => Promise.reject(new Error("boom")));
    expect(bad).toHaveLength(1);
    expect(JSON.parse((bad[0] as { text: string }).text).drawingImages).toBe("not made: boom");
    expect(await outcomeToolResult({ status: "cancelled", file: "a.html" }, () => Promise.reject(new Error("unused")))).toHaveLength(1);
  });

  it("pasted images come last, counted in the JSON and not inlined in it", async () => {
    const pasted = { mimeType: "image/jpeg", data: "/9j/" };
    const content = await outcomeToolResult(sent({ images: [pasted] }), crops);
    expect(content.slice(1)).toEqual([{ type: "image", data: "QUJD", mimeType: "image/png" }, { type: "image", ...pasted }]);
    const json = JSON.parse((content[0] as { text: string }).text);
    expect(json.pastedImages).toBe(1);
    expect(json.images).toBeUndefined();
    expect(await outcomeToolResult(sent({ images: [pasted], result: result() }))).toHaveLength(2);
  });

  it("leaves strokes out and keeps arrows and their elements, with or without crops", async () => {
    const o = sent({ result: result([mark]) });
    for (const content of [await outcomeToolResult(o, async (_f, s) => ({ shapes: s.map((drawing) => ({ drawing })) })), await outcomeToolResult(o)]) {
      const drawn = JSON.parse((content[0] as { text: string }).text).result.drawings[0];
      expect(drawn.strokes).toBeUndefined();
      expect(drawn.arrows).toEqual([{ from: [1, 1], to: [19, 19], fromElement: "#a", toElement: "#b" }]);
      expect(drawn.kind).toBe("mark");
    }
  });

  it("a message carries the crops before the pasted images, whichever lead-in it has", async () => {
    const pasted = { mimeType: "image/jpeg", data: "/9j/" };
    const c = await answerContent(sent({ images: [pasted], combined: "/s/a-combined.html" }), crops);
    for (const kind of ["detached", "restored"] as const) {
      const m = toMessage(kind, c);
      expect(m.images).toEqual([{ mimeType: "image/png", data: "QUJD" }, pasted]);
      expect(m.text).toContain("```json");
      expect(m.text).toContain('"image": "/x/a-1.png"');
      expect(m.text).toContain("/s/a-combined.html");
    }
    expect(toMessage("detached", c).text).toContain("which you showed with `wait: false`");
    expect(toMessage("restored", c).text).toContain("before vc stopped");
  });

  it("a failed crop is named in the message too, and nothing is thrown", async () => {
    const c = await answerContent(sent(), () => Promise.reject(new Error("no Chrome")));
    expect(c.crops).toEqual([]);
    expect(toMessage("detached", c).text).toContain('"drawingImages": "not made: no Chrome"');
  });

  it("with no crop function or no drawing nothing waits, and a message without extras is the bare result", () => {
    expect(needsCrop(sent())).toBe(false);
    expect(needsCrop(sent({ result: result() }), crops)).toBe(false);
    expect(needsCrop(sent(), crops)).toBe(true);
    const m = toMessage("detached", composeAnswer(sent({ result: result() })));
    expect(JSON.parse(m.text.split("```json\n")[1]!.split("\n```")[0]!)).toEqual(result());
  });

  it("vc show: the crops named in the JSON, the pasted images written as files", async () => {
    const pasted = { mimeType: "image/png", data: "QUJD" };
    const c = await answerContent(sent({ images: [pasted] }), crops);
    const written: unknown[] = [];
    const out = toCliFiles(c, (images) => (written.push(...images), ["/s/a-pasted-1.png"]));
    expect(written).toEqual([pasted]);
    expect(out).toMatchObject({ status: "sent", file: "a.html", pastedImages: ["/s/a-pasted-1.png"] });
    expect(out.result.drawings?.[0]).toMatchObject({ image: "/x/a-1.png" });
  });
});
