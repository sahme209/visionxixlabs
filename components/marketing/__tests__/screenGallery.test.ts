import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CAPABILITY_TILES, COMPARE_TILES, CONNECT_TILES, DESKTOP_TILES, FLOW_TILES, HOME_TILES, OPERATE_TILES, PLAN_TILES, SECURITY_TILES, TRUST_TILES, ENTERPRISE_TILES, GUIDE_TILES, BELIEF_TILES, DESIGN_TILES, BUILD_TILES } from "../ProductBento";

describe("screen galleries", () => {
  for (const [name, tiles] of [["home", HOME_TILES], ["security", SECURITY_TILES], ["capabilities", CAPABILITY_TILES], ["operate", OPERATE_TILES], ["desktop", DESKTOP_TILES], ["connect", CONNECT_TILES], ["trust", TRUST_TILES], ["plans", PLAN_TILES], ["flow", FLOW_TILES], ["compare", COMPARE_TILES], ["enterprise", ENTERPRISE_TILES], ["guides", GUIDE_TILES], ["beliefs", BELIEF_TILES], ["design", DESIGN_TILES], ["build", BUILD_TILES]] as const) {
    it(`${name}: every image exists and links to a guide`, () => {
      for (const t of tiles) {
        expect(existsSync(join(process.cwd(), "public", t.src)), t.src).toBe(true);
        expect(t.href.startsWith("/docs/")).toBe(true);
        expect(existsSync(join(process.cwd(), "app", t.href.split("#")[0], "page.tsx")), t.href).toBe(true);
      }
      expect(new Set(tiles.map((t) => t.src)).size).toBe(tiles.length);
    });
    it(`${name}: rows of three fill completely`, () => {
      let used = 0;
      for (const t of tiles) {
        const span = t.wide ? 2 : 1;
        expect(used + span <= 3, `${t.src} would wrap and leave a gap`).toBe(true);
        used = (used + span) % 3;
      }
      expect(used).toBe(0);
    });
  }
});
