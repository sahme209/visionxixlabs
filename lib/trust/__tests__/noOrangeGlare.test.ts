import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { statusBadgeSvg } from "@/lib/status/statusBadge";

/**
 * The owner does not want orange or amber tints anywhere. Gaps, warnings and degraded states on the
 * Trust Center, status and regulation pages use neutral greys (dashed or dimmed) instead.
 */
const ROOTS = ["app/status", "app/(marketing)/trust", "app/(marketing)/change-safety"];
const ORANGE = /\b(?:amber|orange|yellow)-\d{2,3}\b|#(?:f59e0b|fbbf24|f97316|fb923c|fcd34d|fde68a|d4a72c)\b/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" ? [] : files(p);
    return /\.(tsx?|css)$/.test(name) ? [p] : [];
  });
}

describe("no orange glare on trust, status and regulation pages", () => {
  it.each(ROOTS)("%s uses no amber, orange or yellow colour", (root) => {
    for (const f of files(join(process.cwd(), root))) {
      const hit = readFileSync(f, "utf8").match(ORANGE);
      expect(hit?.[0], f).toBeUndefined();
    }
  });

  it("the status badge shows degraded without yellow", () => {
    expect(statusBadgeSvg("degraded")).not.toMatch(ORANGE);
  });
});
