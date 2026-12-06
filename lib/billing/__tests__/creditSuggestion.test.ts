import { describe, expect, it } from "vitest";
import { suggestCreditPack } from "../creditSuggestion";

const packs = [
  { sku: "s", priceCents: 1000, creditCents: 1000, bonusCents: 0 },
  { sku: "m", priceCents: 4000, creditCents: 4000, bonusCents: 0 },
  { sku: "l", priceCents: 50000, creditCents: 50000, bonusCents: 2500 },
];
const day6 = new Date("2026-12-06T12:00:00Z");

describe("suggestCreditPack", () => {
  it("suggests nothing when nothing was used or the balance lasts the month", () => {
    expect(suggestCreditPack({ usedCents: 0, leftCents: 0, now: day6, packs })).toBeNull();
    expect(suggestCreditPack({ usedCents: 550, leftCents: 100_000, now: day6, packs })).toBeNull();
    expect(suggestCreditPack({ usedCents: 550, leftCents: 0, now: day6, packs: [] })).toBeNull();
  });

  it("picks the smallest pack that covers the rest of the month at this month's pace", () => {
    // 5.5 days elapsed, $5.50 used: $1 a day; 25.5 days remain, so $25.50 is needed and $2 is left.
    const s = suggestCreditPack({ usedCents: 550, leftCents: 200, now: day6, packs });
    expect(s).toMatchObject({ sku: "m", shortfallCents: 2350 });
    expect(s?.reason).toContain("Covers the rest of this month");
  });

  it("counts bonus credit and falls back to the largest pack, saying so", () => {
    expect(suggestCreditPack({ usedCents: 11_000, leftCents: 0, now: day6, packs })?.sku).toBe("l");
    const huge = suggestCreditPack({ usedCents: 110_000, leftCents: 0, now: day6, packs });
    expect(huge?.sku).toBe("l");
    expect(huge?.reason).toContain("needs more than one");
  });
});
