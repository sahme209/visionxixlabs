import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { balancedColumns } from "../../cockpit/balancedColumns";

const css = readFileSync(join(process.cwd(), "desktop/src/styles/craft.css"), "utf8");
const round = css.slice(css.indexOf("/* Round 106"));

describe("long release paths fill every row (round 106)", () => {
  it("wraps 13 environments into 5 + 5 + 3, never a single gate on a row", () => {
    expect(balancedColumns(13, 5)).toBe(5);
    expect(balancedColumns(13, 6)).toBe(5);
    expect(balancedColumns(11, 5)).toBe(4);
  });

  it("lays the path out as wrapping rows whose last row widens to the full width", () => {
    expect(round).toContain(".release-path { --c: var(--cols-mid, 5); display: flex; flex-wrap: wrap;");
    expect(round).toMatch(/\.release-path-gate \{ flex: 1 1 calc\(/);
    expect(round).toMatch(/\.environment-flow \{ --c: var\(--cols-mid, 5\); display: flex; flex-wrap: wrap;/);
    expect(round).toContain("--c: var(--cols, 6)");
  });

  it("never draws the track arrow before the first gate of a row", () => {
    expect(round).toMatch(/release-path-gate\[data-row-start-mid\]::before[^{]*\{ display: none; \}/);
    expect(round).toMatch(/li\[data-row-start-mid\] > \.environment-flow-arrow \{ display: none; \}/);
  });
});
