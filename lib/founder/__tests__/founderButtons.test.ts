import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/components/founder/buttons";

describe("founder button styles", () => {
  it("primary is solid white and secondary is outlined, neither tinted", () => {
    expect(BTN_PRIMARY).toContain("bg-white text-black");
    expect(BTN_SECONDARY).toContain("border-white/15");
    for (const c of [BTN_PRIMARY, BTN_SECONDARY]) expect(c).not.toMatch(/(sky|amber|orange|yellow)-/);
  });
  it("no founder screen uses a tinted amber, orange or yellow surface (no glare)", () => {
    const dirs = ["components/founder", "app/founder"];
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) { if (e.name !== "__tests__") walk(p); continue; }
        if (!/\.tsx?$/.test(e.name)) continue;
        const src = readFileSync(p, "utf8");
        // Translucent fills, borders or gradients in warm colours read as glare; small solid dots are fine.
        if (/(bg|border|from|via|to)-(amber|orange|yellow)-\d+\/|(bg|from)-(amber|orange|yellow)-\d+\/\[/.test(src)) offenders.push(p);
      }
    };
    dirs.forEach(walk);
    expect(offenders).toEqual([]);
  });
});
