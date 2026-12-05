// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Design tokens (docs/product/design-tokens.md, owner request 2026-12-05): the app looks
 * finished because it uses few values everywhere. This guard stops one-off values coming back.
 *   - text is 12px or larger; 11px only for uppercase eyebrows and badges
 *   - corner radii are 6px (controls) or 12px (cards, menus); 4px and below for tiny marks; pills are full
 *   - transitions run for .12s, .18s or .24s
 * The Agent tab files are owned by another thread and join when it adopts the tokens.
 */
const ROOT = join(__dirname, "..", "..", "..");
const SCOPES = ["desktop/src", "components/cockpit", "components/auth", "app/control"];
const SKIPPED = /(?:^|\/)Agent[A-Z]\w*\.(?:tsx|css)$/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(tsx|css)$/.test(name) && !/\.test\./.test(name) && !SKIPPED.test(path)) out.push(path);
  }
  return out;
}

const SMALL_UTILITY = /text-\[(\d*\.?\d+)px\]/g;
const KEEPS_11 = /uppercase|kbd|studio-profile|agent-/;

function pixels(value: string): number | null {
  const match = /^(\d*\.?\d+)(px|rem)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * (match[2] === "rem" ? 16 : 1);
}

function seconds(value: string, unit: string): number {
  return unit === "ms" ? Number(value) / 1000 : Number(value);
}

describe("design tokens in the desktop app and cockpit", () => {
  const sources = SCOPES.flatMap(scope => files(join(ROOT, scope)));
  const problems: string[] = [];

  for (const path of sources) {
    const name = relative(ROOT, path);
    const lines = readFileSync(path, "utf8").split("\n");
    lines.forEach((line, index) => {
      const at = `${name}:${index + 1}`;
      if (path.endsWith(".tsx")) {
        for (const match of line.matchAll(SMALL_UTILITY)) {
          const size = Number(match[1]);
          if (size < 11 || (size < 12 && !line.includes("uppercase"))) problems.push(`${at} text ${match[1]}px is below the 12px minimum`);
          if (!Number.isInteger(size)) problems.push(`${at} text ${match[1]}px is not a whole size`);
        }
        return;
      }
      for (const match of line.matchAll(/font-size:\s*(\d*\.?\d+)px/g)) {
        const size = Number(match[1]);
        if (size < 11 || (size < 12 && !KEEPS_11.test(line))) problems.push(`${at} font-size ${match[1]}px is below the 12px minimum`);
      }
      for (const match of line.matchAll(/border-radius:\s*([^;}\s]+)\s*[;}]/g)) {
        const size = pixels(match[1]);
        if (size !== null && size > 4 && size < 99 && size !== 6 && size !== 12) problems.push(`${at} border-radius ${match[1]} is not 6px or 12px`);
      }
      for (const declaration of line.matchAll(/transition(?:-duration)?:\s*([^;}]+)/g)) {
        for (const match of declaration[1].matchAll(/(?<![\w.])(\d*\.?\d+)(ms|s)\b/g)) {
          const time = seconds(match[1], match[2]);
          if (time >= 0.09 && time <= 0.3 && ![0.12, 0.18, 0.24].includes(Number(time.toFixed(3)))) problems.push(`${at} transition ${match[0]} is not .12s, .18s or .24s`);
        }
      }
    });
  }

  it("scans real files", () => {
    expect(sources.length).toBeGreaterThan(100);
  });

  it("uses only token values for text size, corner radius and transition time", () => {
    expect(problems).toEqual([]);
  });
});
