import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const craft = readFileSync(join(root, "app/v19-craft.css"), "utf8");
const layout = readFileSync(join(root, "app/layout.tsx"), "utf8");

describe("public craft layer", () => {
  it("loads after the other public stylesheets so its scale wins", () => {
    const order = ["./globals.css", "./orbit-public.css", "./v19-showcase.css", "./v19-craft.css"].map((file) => layout.indexOf(`import "${file}"`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("only styles pages that carry the public navigation", () => {
    const selectors = craft.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((rule) => rule.split("{")[0].trim()).filter((s) => s && !s.startsWith("@") && !/^(from|to|\d+%)$/.test(s));
    for (const selector of selectors) for (const part of selector.split(/,\n/)) expect(part.trim().startsWith("body:has(.site-navigation)"), part).toBe(true);
  });

  it("keeps motion optional and artwork behind a dark panel, never under copy", () => {
    expect(craft).toContain("prefers-reduced-motion: reduce");
    expect(craft).toMatch(/\.craft-closing\)::after \{[^}]*background: linear-gradient\(180deg, rgb\(14 13 11 \/ \.93\)/);
  });
  it("never puts the painting back behind interior page headlines", () => {
    const after = craft.slice(craft.indexOf("Round 6: no warm glare"));
    expect(after.length).toBeGreaterThan(0);
    const rules = after.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((rule) => rule.split("{"));
    for (const parts of rules) if (parts[parts.length - 2]?.includes(".public-page-hero::before")) expect(parts[parts.length - 1], parts[parts.length - 2]).not.toMatch(/url\(|image-set\(/);
  });
});
