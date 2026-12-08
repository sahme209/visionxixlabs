import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * The desktop app compiles lib/reach/reach.ts with only desktop/package.json installed, so nothing Reach imports
 * (directly or through relative imports) may use a package the desktop doesn't have. `yaml` broke this once (PR 1516).
 */
const ROOT_ONLY = ["yaml"];

function walk(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s+["']([^"']+)["']/g)) {
    const spec = m[1];
    if (!spec.startsWith(".")) continue;
    const base = resolve(dirname(file), spec);
    const hit = [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).find(existsSync);
    if (hit) walk(hit, seen);
  }
  return seen;
}

describe("Reach import chain stays desktop-safe", () => {
  it("never reaches a root-only package", () => {
    const files = walk(resolve(__dirname, "../reach.ts"));
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const pkg of ROOT_ONLY) if (new RegExp(`from\\s+["']${pkg}["']`).test(src)) offenders.push(`${f} imports ${pkg}`);
    }
    expect(offenders).toEqual([]);
  });
});
