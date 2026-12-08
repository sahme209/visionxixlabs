import { describe, expect, it } from "vitest";
import { balanceParts, buildMonthStatement } from "../monthStatement";

const services = { services: 6, freeServices: 10, chargedCents: 0, listCents: 0, reason: "within_free" as const };

describe("this month's statement", () => {
  it("lists each thing a workspace could pay for and totals only what was charged", () => {
    const s = buildMonthStatement({ ai: { settledCents: 3410, pendingCalls: 12 }, services, savingsCents: 17400, paidServices: { active: 3, endingSoon: 0 }, members: 14 });
    expect(s.lines.map((l) => l.key)).toEqual(["ai", "services", "paid_services", "members"]);
    expect(s.lines[0]).toMatchObject({ amount: "$34.10 settled", detail: "Charged at provider cost · 12 actions still settling" });
    expect(s.lines[1]).toMatchObject({ amount: "$0.00", detail: "6 services this month · 10 free" });
    expect(s.lines[3]).toMatchObject({ amount: "$0.00", detail: "14 people · never charged per user" });
    expect(s.totalCents).toBe(3410);
    expect(s.freeCents).toBe(17400);
  });

  it("adds charged production services to the total", () => {
    const s = buildMonthStatement({ ai: { settledCents: 100, pendingCalls: 0 }, services: { ...services, services: 12, chargedCents: 5800, listCents: 5800, reason: "charged" }, savingsCents: 0, paidServices: undefined, members: 1 });
    expect(s.totalCents).toBe(5900);
    expect(s.lines[2].detail).toBe("1 person · never charged per user");
  });

  it("withholds the total when a charged source could not be read, instead of adding up the rest", () => {
    expect(buildMonthStatement({ ai: null, services, savingsCents: 0, paidServices: undefined, members: 3 })).toMatchObject({ totalCents: null, lines: [{ amount: "Settled amount unavailable" }, {}, {}] });
    const noServices = buildMonthStatement({ ai: { settledCents: 30, pendingCalls: 0 }, services: null, savingsCents: 0, paidServices: undefined, members: null });
    expect(noServices.totalCents).toBeNull();
    expect(noServices.lines[1].amount).toBe("Unavailable");
    expect(noServices.lines[2]).toMatchObject({ key: "members", detail: "Never charged per user" });
  });

  it("leaves out production services where they do not apply and paid services when none run", () => {
    const s = buildMonthStatement({ ai: { settledCents: 30, pendingCalls: 0 }, services: undefined, savingsCents: 0, paidServices: { active: 0, endingSoon: 0 }, members: 3 });
    expect(s.lines.map((l) => l.key)).toEqual(["ai", "members"]);
    expect(s.totalCents).toBe(30);
  });

  it("marks paid services that end soon", () => {
    const s = buildMonthStatement({ ai: { settledCents: 0, pendingCalls: 0 }, services, savingsCents: 0, paidServices: { active: 2, endingSoon: 1 }, members: 3 });
    expect(s.lines[2]).toMatchObject({ tone: "amber", detail: "2 running, paid up front by card · 1 ending soon" });
  });
});

describe("balance meter parts", () => {
  it("splits used, held and left without passing 100%", () => {
    expect(balanceParts({ totalCents: 12500, usedCents: 3410, heldCents: 450 })).toEqual({ usedPct: 27.3, heldPct: 3.6, leftPct: 69.1 });
    expect(balanceParts({ totalCents: 1000, usedCents: 5000, heldCents: 300 })).toEqual({ usedPct: 100, heldPct: 0, leftPct: 0 });
    expect(balanceParts({ totalCents: 0, usedCents: 0, heldCents: 0 })).toEqual({ usedPct: 0, heldPct: 0, leftPct: 0 });
  });
});

describe("From July 2027 preview", () => {
  const base = { ai: { settledCents: 0, pendingCalls: 0 }, savingsCents: 0, paidServices: undefined, members: 3 };
  it("says what a month like this would cost once charging starts, while today's charge stays zero", () => {
    const s = buildMonthStatement({ ...base, services: { services: 29, freeServices: 25, chargedCents: 0, listCents: 6000, reason: "before_charging_starts" }, savingsCents: 6000 });
    expect(s.preview).toEqual({ label: "From 1 July 2027", detail: "A month like this one at today's published prices: 29 services, 25 free, 4 services paid. Nothing is charged for services before then.", cents: 6000 });
    expect(s.totalCents).toBe(0);
  });
  it("has no preview inside the free services, once charged, or when the count is unread", () => {
    expect(buildMonthStatement({ ...base, services: { services: 4, freeServices: 25, chargedCents: 0, listCents: 0, reason: "within_free" } }).preview).toBeNull();
    expect(buildMonthStatement({ ...base, services: { services: 29, freeServices: 25, chargedCents: 6000, listCents: 6000, reason: "charged" } }).preview).toBeNull();
    expect(buildMonthStatement({ ...base, services: null }).preview).toBeNull();
  });
});
