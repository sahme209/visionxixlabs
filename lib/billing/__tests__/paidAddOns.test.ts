import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUDITOR_ROOM, AUDITOR_ROOM_BUTTON, PAID_ADD_ONS, paidAddOnsLive } from "../paidAddOns";
import { findAddOn, findAddOnsForPlan, isOfferedAddOn } from "../addOnCatalog";
import { findPlan } from "../planRegistry";

describe("paid add-ons", () => {
  it("stay off unless the owner turns them on", () => {
    expect(paidAddOnsLive({})).toBe(false);
    expect(paidAddOnsLive({ V19_PAID_ADDONS: "true" })).toBe(false);
    expect(paidAddOnsLive({ V19_PAID_ADDONS: "on" })).toBe(true);
  });
  it("each name a price, a place and the free path next to it", () => {
    expect(PAID_ADD_ONS.map((a) => a.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const a of PAID_ADD_ONS) { expect(a.priceLine).toMatch(/\$/); expect(a.placement.length).toBeGreaterThan(5); expect(a.freePath.length).toBeGreaterThan(5); }
  });
  it("Auditor Room shows its price on the button and is never sold as a credit pack", () => {
    expect(AUDITOR_ROOM_BUTTON).toBe("Open auditor room, $299");
    const addOn = findAddOn(AUDITOR_ROOM.sku)!;
    expect(addOn).toMatchObject({ category: "services", priceCents: 29_900, deliveredAICreditsCents: 0 });
    expect(isOfferedAddOn(addOn)).toBe(false);
    expect(findAddOnsForPlan(findPlan("business")).some((a) => a.sku === AUDITOR_ROOM.sku)).toBe(false);
  });
  it("the room cannot be bought while add-ons are off (route checks the switch first)", () => {
    const route = readFileSync("app/api/control/auditor-rooms/route.ts", "utf8");
    const post = route.slice(route.indexOf("export async function POST"));
    expect(post.indexOf("paidAddOnsLive()")).toBeGreaterThan(0);
    expect(post.indexOf("paidAddOnsLive()")).toBeLessThan(post.indexOf("createAuditorRoomIntent("));
  });
});
