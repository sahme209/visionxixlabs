// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "flightPath.css"), "utf8");

it("follows the design tokens: text 12px or larger, product motion curve, no orange", () => {
  for (const m of css.matchAll(/(?:font-size:\s*|font:\s*(?:\d+\s+)?)(\d+(?:\.\d+)?)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(12);
  for (const m of css.matchAll(/transition:[^;]*?(\.\d+)s/g)) expect([".12", ".18", ".24"]).toContain(m[1]);
  expect(css).not.toMatch(/#(?:fb923c|f97316|ea580c|c2410c|fdba74|fed7aa)\b/i);
  expect(css).toContain("cubic-bezier(.2, 0, 0, 1)");
});

it("stops all motion for people who ask for reduced motion", () => {
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*{[^}]*animation: none !important/);
});
