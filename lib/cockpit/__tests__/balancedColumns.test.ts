import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { balancedColumns } from "../balancedColumns";

describe("balancedColumns", () => {
  it("keeps a short path on one row", () => {
    expect(balancedColumns(3, 6)).toBe(3);
    expect(balancedColumns(6, 6)).toBe(6);
  });
  it("wraps a long path into even rows", () => {
    expect(balancedColumns(12, 6)).toBe(6);
    expect(balancedColumns(7, 6)).toBe(4);
    expect(balancedColumns(12, 5)).toBe(4);
    expect(balancedColumns(13, 5)).toBe(5);
    expect(balancedColumns(13, 6)).toBe(5);
  });
  it("never returns less than one column", () => {
    expect(balancedColumns(0, 6)).toBe(1);
    expect(balancedColumns(5, 0)).toBe(1);
  });
  it("no row ever holds more than the maximum", () => {
    for (let n = 1; n <= 40; n += 1) for (const max of [4, 6]) expect(balancedColumns(n, max)).toBeLessThanOrEqual(max);
  });
});

describe("long environment paths wrap instead of overlapping", () => {
  const css = readFileSync("components/cockpit/cockpit.css", "utf8");
  it("the Governance path is a wrapping grid, not a sideways scroller", () => {
    const rule = css.match(/\n\.cockpit-gates-path \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain("display: grid");
    expect(rule).not.toContain("overflow-x");
  });
  it("Overview promotion tiles sit in a grid and cannot shrink into each other", () => {
    expect(css).toMatch(/\.cockpit-flow-path \{ display: grid;/);
    expect(readFileSync("components/cockpit/RecentDeploymentsPanel.tsx", "utf8")).toContain("cockpit-flow-path");
  });
});
