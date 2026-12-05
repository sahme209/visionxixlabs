import { describe, expect, it } from "vitest";
import { driversFromRecords, requiredAcquisitionGrowth, runModel, sanitizeDrivers, type Drivers } from "../growthModel";

const now = new Date("2026-12-05T00:00:00Z");
const base: Drivers = { startMrrCents: 100_000, startCustomers: 5, newPerMonth: 5, acquisitionGrowth: 0.1, arpaCents: 20_000, churn: 0.02, expansion: 0.01 };

describe("growth model", () => {
  it("starts from today and compounds customers and revenue month by month", () => {
    const r = runModel(base, now);
    expect(r.months[0]).toMatchObject({ index: 0, month: "2026-12", mrrCents: 100_000, arrCents: 1_200_000, customers: 5 });
    expect(r.months[1].mrrCents).toBe(Math.round(100_000 * 0.98 * 1.01 + 5 * 20_000));
    expect(r.months[1].customers).toBe(Math.round(5 * 0.98 + 5));
    expect(r.months.at(-1)!.month).toBe("2036-12");
    expect(r.netRevenueRetention).toBeCloseTo(Math.pow(0.98 * 1.01, 12), 6);
  });
  it("dates each milestone, and leaves one beyond the window as not reached", () => {
    const fast = runModel(base, now);
    expect(fast.milestones.map((m) => m.arrCents)).toEqual([100_000_000, 1_000_000_000, 5_000_000_000, 10_000_000_000]);
    expect(fast.milestones[0].index).toBeGreaterThan(0);
    const flat = runModel({ ...base, acquisitionGrowth: 0, newPerMonth: 1 }, now);
    expect(flat.milestones.at(-1)!.month).toBeNull();
  });
  it("finds the acquisition growth the goal needs by a date, or says it cannot be done", () => {
    const g = requiredAcquisitionGrowth(base, now, 84)!;
    expect(g).toBeGreaterThan(0);
    expect(runModel({ ...base, acquisitionGrowth: g }, now, 84).milestones.at(-1)!.index).not.toBeNull();
    expect(runModel({ ...base, acquisitionGrowth: g - 0.01 }, now, 84).milestones.at(-1)!.index).toBeNull();
    expect(requiredAcquisitionGrowth({ ...base, arpaCents: 1, startMrrCents: 0, churn: 0.5 }, now, 12)).toBeNull();
    expect(requiredAcquisitionGrowth({ ...base, startMrrCents: 1e12 }, now, 12)).toBe(0);
  });
  it("keeps typed drivers inside sane ranges", () => {
    expect(sanitizeDrivers({ ...base, churn: 5, acquisitionGrowth: Number.NaN, startCustomers: -3 })).toMatchObject({ churn: 0.5, acquisitionGrowth: -0.5, startCustomers: 0 });
  });
  it("takes drivers from the records and marks the rest as assumptions", () => {
    const pre = driversFromRecords({ mrrCents: 0, payingCustomers: 0, firstTimePayers: [0, 0, 0], listPriceCents: 2_900 });
    expect(pre.drivers).toMatchObject({ startMrrCents: 0, newPerMonth: 1, arpaCents: 2_900 });
    expect(pre.assumed).toEqual(expect.arrayContaining(["newPerMonth", "arpaCents", "acquisitionGrowth", "churn", "expansion"]));
    const real = driversFromRecords({ mrrCents: 60_000, payingCustomers: 3, firstTimePayers: [1, 0, 2, 4], listPriceCents: 2_900 });
    expect(real.drivers.arpaCents).toBe(20_000);
    expect(real.drivers.newPerMonth).toBe(2);
    expect(real.drivers.acquisitionGrowth).toBeCloseTo(Math.pow(4, 1 / 3) - 1, 2);
    expect(real.assumed).not.toContain("arpaCents");
  });
});
