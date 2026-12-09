import { describe, expect, it } from "vitest";
import { HISTORY_DAYS, HISTORY_LIST_MAX, healthHistory, type DatedSnapshot } from "../healthHistory";
import type { HealthSnapshot } from "../healthWatch";

const now = new Date("2026-12-09T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const snap = (n: number, bands: HealthSnapshot): DatedSnapshot => ({ at: daysAgo(n), bands });

describe("healthHistory", () => {
  it("says so when there is no snapshot, with 30 empty days", () => {
    const h = healthHistory([], now);
    expect(h.days).toHaveLength(HISTORY_DAYS);
    expect(h.days.every((d) => d.counts === null)).toBe(true);
    expect(h.latest).toBeNull();
    expect(h.week).toBeNull();
    expect(h.headline).toContain("No health snapshot");
    expect(h.days[HISTORY_DAYS - 1].day).toBe("2026-12-09");
  });

  it("one snapshot gives counts but no changes", () => {
    const h = healthHistory([snap(0, { a: "at_risk", b: "healthy" })], now);
    expect(h.latest?.counts).toEqual({ healthy: 1, watch: 0, at_risk: 1, new: 0 });
    expect(h.latest?.paying).toBe(2);
    expect(h.week).toBeNull();
    expect(h.headline).toBe("1 paying customer at risk of 2. Changes show once there is more than one day of snapshots.");
  });

  it("keeps gaps as null, never zero, and uses the latest snapshot of a day", () => {
    const h = healthHistory([
      { at: new Date("2026-12-09T01:00:00Z"), bands: { a: "healthy" } },
      { at: new Date("2026-12-09T09:00:00Z"), bands: { a: "at_risk" } },
      snap(3, { a: "watch" }),
    ], now);
    const today = h.days.find((d) => d.day === "2026-12-09")!;
    expect(today.counts?.at_risk).toBe(1);
    expect(h.days.find((d) => d.day === "2026-12-07")?.counts).toBeNull();
    expect(h.days.find((d) => d.day === "2026-12-06")?.counts?.watch).toBe(1);
  });

  it("ignores snapshots outside the window or in the future", () => {
    const h = healthHistory([snap(45, { a: "at_risk" }), { at: new Date(now.getTime() + 3_600_000), bands: { a: "healthy" } }], now);
    expect(h.snapshots).toBe(0);
  });

  it("compares with the snapshot nearest a week back: slipped, came back, stuck", () => {
    const stuck: HealthSnapshot = { s: "at_risk" };
    const snaps: DatedSnapshot[] = [];
    for (let d = 20; d >= 8; d--) snaps.push(snap(d, { ...stuck, a: "healthy", b: "at_risk" }));
    snaps.push(snap(7, { ...stuck, a: "healthy", b: "at_risk", c: "watch" }));
    for (let d = 6; d >= 1; d--) snaps.push(snap(d, { ...stuck, a: "watch", b: "at_risk", c: "watch" }));
    snaps.push(snap(0, { ...stuck, a: "at_risk", b: "watch", c: "at_risk" }));
    const h = healthHistory(snaps, now);
    expect(h.week?.since.toISOString()).toBe(daysAgo(7).toISOString());
    expect(h.week?.slipped).toEqual(["a", "c"]);
    expect(h.week?.cameBack).toEqual(["b"]);
    expect(h.week?.stuck).toEqual(["s"]);
    expect(h.week?.atRiskThen).toBe(2);
    expect(h.week?.atRiskNow).toBe(3);
    expect(h.headline).toBe("3 paying customers at risk, up from 2 over 7 days; 2 slipped and 1 came back; 1 has stayed at risk for 14 days or more.");
  });

  it("does not call anyone stuck when the snapshots do not reach back 14 days", () => {
    const h = healthHistory([snap(5, { s: "at_risk" }), snap(0, { s: "at_risk" })], now);
    expect(h.week?.stuck).toEqual([]);
    expect(h.headline).toBe("1 paying customer at risk, the same as 5 days ago.");
  });

  it("is not stuck after a single day out of at risk", () => {
    const snaps = [snap(16, { s: "at_risk" }), snap(10, { s: "watch" }), snap(0, { s: "at_risk" })];
    expect(healthHistory(snaps, now).week?.stuck).toEqual([]);
  });

  it("caps the named lists but counts everyone, and says yesterday for a day apart", () => {
    const before: HealthSnapshot = {};
    const after: HealthSnapshot = {};
    for (let i = 0; i < 12; i++) { before[`w${String(i).padStart(2, "0")}`] = "healthy"; after[`w${String(i).padStart(2, "0")}`] = "at_risk"; }
    const h = healthHistory([snap(1, before), snap(0, after)], now);
    expect(h.week?.slipped).toHaveLength(HISTORY_LIST_MAX);
    expect(h.week?.slippedCount).toBe(12);
    expect(h.headline).toBe("12 paying customers at risk, up from 0 since yesterday; 12 slipped and 0 came back.");
  });

  it("a workspace that stopped paying while at risk counts as came back from the list", () => {
    const h = healthHistory([snap(7, { gone: "at_risk" }), snap(0, {})], now);
    expect(h.week?.cameBack).toEqual(["gone"]);
  });
});
