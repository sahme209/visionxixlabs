import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { EARLY_SIGNUP_RULE, SERVICE_PRICING, isEarlySignup, serviceCharge } from "../servicePricing";

const early = new Date("2026-12-01T00:00:00Z"), late = new Date("2027-08-01T00:00:00Z");

describe("production service pricing", () => {
  it("charges nothing before 1 July 2027 but shows the list price", () => {
    expect(serviceCharge({ month: "2027-06", services: 40, workspaceCreatedAt: late })).toMatchObject({ listCents: 30 * 1500, chargedCents: 0, reason: "before_charging_starts" });
  });
  it("gives 10 free, then $15 each up to 100 and $10 above", () => {
    expect(serviceCharge({ month: "2027-09", services: 10, workspaceCreatedAt: late })).toMatchObject({ chargedCents: 0, reason: "within_free" });
    expect(serviceCharge({ month: "2027-09", services: 50, workspaceCreatedAt: late })).toMatchObject({ standardServices: 40, volumeServices: 0, chargedCents: 40 * 1500, reason: "charged" });
    expect(serviceCharge({ month: "2027-09", services: 200, workspaceCreatedAt: late })).toMatchObject({ standardServices: 90, volumeServices: 100, chargedCents: 90 * 1500 + 100 * 1000 });
  });
  it("keeps 25 free for life for early sign-ups", () => {
    expect(isEarlySignup(early)).toBe(true);
    expect(isEarlySignup(new Date(`${SERVICE_PRICING.chargingStarts}T00:00:00Z`))).toBe(false);
    expect(serviceCharge({ month: "2029-01", services: 30, workspaceCreatedAt: early })).toMatchObject({ freeServices: 25, chargedCents: 5 * 1500 });
  });
  it("waives charges during an import grace period", () => {
    expect(serviceCharge({ month: "2027-09", services: 50, workspaceCreatedAt: late, importGraceUntil: new Date("2027-12-01T00:00:00Z") })).toMatchObject({ chargedCents: 0, reason: "import_grace", listCents: 40 * 1500 });
    expect(serviceCharge({ month: "2027-12", services: 50, workspaceCreatedAt: late, importGraceUntil: new Date("2027-12-01T00:00:00Z") }).reason).toBe("charged");
  });
});

describe("early sign-up rule wording", () => {
  it("is stated identically on /plans, /personal and /docs/usage-billing", () => {
    expect(EARLY_SIGNUP_RULE).toContain(String(SERVICE_PRICING.earlySignupFreeServices));
    expect(readFileSync("app/(marketing)/plans/page.tsx", "utf8")).toContain("{EARLY_SIGNUP_RULE}");
    expect(readFileSync("app/(marketing)/personal/page.tsx", "utf8")).toContain("${EARLY_SIGNUP_RULE}");
    expect(readFileSync("app/docs/usage-billing/page.tsx", "utf8")).toContain(EARLY_SIGNUP_RULE);
  });
});
