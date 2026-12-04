import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SessionFiles } from "../../../src/server/session/session-files.js";
import { tempDir } from "../helpers.js";

describe("server/session-files.ts", () => {
  it("result.json is replaced whole and leaves no temp file behind", () => {
    const files = new SessionFiles(tempDir(), "s1");
    files.writeResult({ screen: "a.html", choices: ["x"] });
    files.writeResult({ screen: "b.html", choices: ["y"] });
    expect(JSON.parse(readFileSync(files.resultPath, "utf8"))).toEqual({ screen: "b.html", choices: ["y"] });
    expect(statSync(files.resultPath).mode & 0o777).toBe(0o600);
    expect(readdirSync(files.dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("events rolls over to events.1 once it passes the size cap", () => {
    const files = new SessionFiles(tempDir(), "s1", 200);
    const events = files.dir + "/events";
    for (let i = 0; i < 4; i++) files.appendEvent({ i, pad: "x".repeat(60) });
    expect(existsSync(events + ".1")).toBe(true);
    const all = [events + ".1", events].flatMap((p) => readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l).i));
    expect(all).toEqual([0, 1, 2, 3]);
    expect(statSync(events).size).toBeLessThan(200);
  });

  it("writeFile saves plain names in content/ 0600, never overwrites, and refuses paths", () => {
    const files = new SessionFiles(tempDir(), "s1");
    const path = files.writeFile("compare-a-1-1280-light-page.png", Buffer.from("png"));
    expect(path).toBe(files.content + "/compare-a-1-1280-light-page.png");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(() => files.writeFile("compare-a-1-1280-light-page.png", Buffer.from("x"))).toThrow();
    for (const bad of ["../x.png", "a/../../x.png", "sub/x.png", "..png", "x.html", ".hidden.png"]) expect(() => files.writeFile(bad, Buffer.from("x")), bad).toThrow();
  });

  it("writeFile takes the raster images a vc show screen links to, never SVG or a disguised name", () => {
    const files = new SessionFiles(tempDir(), "s1");
    for (const ok of ["shot-img1.jpg", "shot-img2.jpeg", "shot-img3.gif", "shot-img4.webp"]) expect(files.writeFile(ok, Buffer.from("x"))).toBe(`${files.content}/${ok}`);
    for (const bad of ["a.svg", "a.png.exe", "../x.jpg", "a.jpg/b"]) expect(() => files.writeFile(bad, Buffer.from("x")), bad).toThrow();
  });

  it("newScreenPath refuses a bad or taken name without writing anything", () => {
    const files = new SessionFiles(tempDir(), "s1");
    expect(files.newScreenPath("a.html")).toBe(`${files.content}/a.html`);
    expect(readdirSync(files.content)).toEqual([]);
    files.writeScreen("a.html", "<p>a</p>");
    expect(() => files.newScreenPath("a.html")).toThrow(/already exists/);
    expect(() => files.newScreenPath("../a.html")).toThrow(/must look like/);
  });
});
