// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Owner rule (2026-12-05): no orange or amber glare in the desktop app or the cockpit.
 * Orange is not a colour of these two products at all, and amber may only be a small data
 * colour (a dot, a chart bar, text), never a tinted surface or a tinted border.
 */
const ROOT = join(__dirname, "..", "..", "..");
const SCOPES = ["desktop/src", "components/cockpit", "components/auth", "app/control"];

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(tsx|css)$/.test(name) && !/\.test\./.test(name)) out.push(path);
  }
  return out;
}

const ORANGE_HEX = /#(?:fb923c|f97316|ea580c|c2410c|fdba74|fed7aa|f54e00|ff783d|ff6424)\b/i;
const ORANGE_UTILITY = /(?<![\w-])(?:[a-z-]+:)*(?:bg|border|text|outline|ring|accent|from|via|to|fill|stroke|shadow|decoration)-orange-\d/;
const TINTED_BORDER = /(?<![\w-])(?:[a-z-]+:)*border-(?:amber|yellow)-\d+\/(?:\[[\d.]+\]|[\d.]+)/;
const TINTED_SURFACE = /(?<![\w-])(?:[a-z-]+:)*bg-(?:amber|yellow)-\d+\/(\[[\d.]+\]|[\d.]+)/g;

function tintedSurface(line: string): boolean {
  for (const match of line.matchAll(TINTED_SURFACE)) {
    const raw = match[1].replace(/[[\]]/g, "");
    const percent = raw.startsWith("0.") || raw.startsWith(".") ? Number(raw) * 100 : Number(raw);
    // Up to 16% opacity is a wash behind content (a banner); stronger values are data marks.
    if (percent <= 16) return true;
  }
  return false;
}

describe("no orange or amber glare in desktop and cockpit", () => {
  const sources = SCOPES.flatMap(scope => files(join(ROOT, scope)));

  it("scans the desktop and cockpit sources", () => {
    expect(sources.length).toBeGreaterThan(200);
  });

  it("has no orange colour and no amber-tinted surface or border", () => {
    const found: string[] = [];
    for (const path of sources) {
      const css = path.endsWith(".css");
      readFileSync(path, "utf8").split("\n").forEach((line, index) => {
        const where = `${relative(ROOT, path)}:${index + 1}`;
        if (ORANGE_HEX.test(line)) found.push(`${where} orange colour value`);
        if (css) return;
        if (ORANGE_UTILITY.test(line)) found.push(`${where} orange utility class`);
        if (TINTED_BORDER.test(line)) found.push(`${where} amber-tinted border`);
        if (tintedSurface(line)) found.push(`${where} amber-tinted surface`);
      });
    }
    expect(found).toEqual([]);
  });
});
