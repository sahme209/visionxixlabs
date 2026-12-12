import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import vercelConfig from "@/vercel.json";

// Routes on the schedule that answer only POST. Keep in step with NOT_WIRED in engineOverview.server.ts.
const NOT_WIRED = new Set<string>();

describe("every scheduled job records its runs", () => {
  const paths = [...new Set((vercelConfig as { crons: Array<{ path: string }> }).crons.map((c) => c.path.split("?")[0]))];
  it.each(paths.filter((p) => !NOT_WIRED.has(p)))("%s wraps its GET with withEngineRun under its own path", (path) => {
    const src = readFileSync(join(process.cwd(), "app", path, "route.ts"), "utf8");
    expect(src).toContain(`export const GET = withEngineRun("${path}", `);
  });

  it("lists the routes the scheduler can't start in the Engine page", async () => {
    const src = readFileSync(join(process.cwd(), "lib/engine/engineOverview.server.ts"), "utf8");
    for (const p of NOT_WIRED) {
      expect(src).toContain(`"${p}"`);
      expect(readFileSync(join(process.cwd(), "app", p, "route.ts"), "utf8")).not.toMatch(/export (async function|const) GET\b/);
    }
  });
});
