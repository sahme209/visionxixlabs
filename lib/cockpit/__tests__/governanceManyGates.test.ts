import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("components/cockpit/cockpit.css", "utf8");
const round = css.slice(css.indexOf("/* Round 107"));

describe("Governance with many environments (round 107)", () => {
  it("moves the Agent decisions card under the path once the gates wrap", () => {
    expect(round).toContain(".cockpit-gates-body:has(> .cockpit-gates-path > li:nth-child(6)) { grid-template-columns: minmax(0, 1fr); }");
    expect(round).toMatch(/> \.cockpit-gates-agents \{ flex-direction: row;/);
  });
  it("fills every row and never starts a row with an arrow", () => {
    expect(round).toMatch(/display: flex; flex-wrap: wrap;/);
    expect(round).toContain("flex: 1 1 calc((100% - (var(--c) - 1) * 28px) / var(--c) - 1px)");
    expect(round).toMatch(/\[data-row-start-mid\]::before, [^{]+\[data-row-start-mid\]::after \{ display: none; \}/);
    expect(round).toMatch(/\[data-row-start\]::before, [^{]+\[data-row-start\]::after \{ display: none; \}/);
    expect(round).not.toContain(":is(::");
  });
});
