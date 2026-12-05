// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyHostStyles } from "../../src/runtime/mcp-app";

describe("runtime/mcp-app.ts host styles", () => {
  it("maps the host's standard variables onto vc's tokens and its font, and sets the scheme", () => {
    const doc = document.implementation.createHTMLDocument("card");
    applyHostStyles(doc, {
      theme: "dark",
      styles: { variables: { "--color-background-primary": "light-dark(#fff, #171717)", "--color-text-primary": "#fafafa", "--font-sans": "Anthropic Sans, sans-serif", "--shadow-sm": "0 1px 2px #000" } },
    });
    const root = doc.documentElement;
    expect(root.dataset.hostTheme).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
    expect(root.style.getPropertyValue("--bg-secondary")).toBe("light-dark(#fff, #171717)");
    expect(root.style.getPropertyValue("--text-primary")).toBe("#fafafa");
    expect(root.style.getPropertyValue("--vcx-font")).toBe("Anthropic Sans, sans-serif");
    // Variables with no vc counterpart are left alone.
    expect(root.style.getPropertyValue("--shadow-sm")).toBe("");
  });

  it("refuses values that would smuggle declarations, and leaves out what the host does not send", () => {
    const doc = document.implementation.createHTMLDocument("card");
    applyHostStyles(doc, { styles: { variables: { "--color-text-primary": "red; background: url(x)", "--color-border-primary": "#ccc}body{display:none", "--color-text-secondary": 3 } } });
    const root = doc.documentElement;
    expect(root.style.getPropertyValue("--text-primary")).toBe("");
    expect(root.style.getPropertyValue("--border")).toBe("");
    expect(root.style.getPropertyValue("--text-secondary")).toBe("");
    expect(root.dataset.hostTheme).toBeUndefined();
  });
});
