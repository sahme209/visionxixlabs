import { describe, expect, it } from "vitest";
import { EVALUATION, EVALUATION_REFUSAL, decideEvaluation } from "../evaluationCredit";
import { findAddOn, isOfferedAddOn } from "../addOnCatalog";

const now = new Date("2026-12-02T12:00:00Z");
const base = { domain: "acme.com", alreadyStartedHere: false, domainUsedElsewhere: false, startedToday: 0, now };

describe("self-serve company evaluation", () => {
  it("grants $100 of AI credit for 60 days to a company domain", () => {
    expect(decideEvaluation(base)).toEqual({ start: true, cents: 10_000, expiresAt: new Date("2027-01-31T12:00:00Z") });
  });

  it("refuses personal mail, a second start, a domain used elsewhere and past the daily cap", () => {
    expect(decideEvaluation({ ...base, domain: null })).toEqual({ start: false, reason: "no_company_domain" });
    expect(decideEvaluation({ ...base, alreadyStartedHere: true })).toEqual({ start: false, reason: "already_started" });
    expect(decideEvaluation({ ...base, domainUsedElsewhere: true })).toEqual({ start: false, reason: "domain_used_elsewhere" });
    expect(decideEvaluation({ ...base, startedToday: EVALUATION.dailyCap })).toEqual({ start: false, reason: "daily_limit_reached" });
  });

  it("explains every refusal in plain words", () => {
    for (const reason of ["already_started", "no_company_domain", "domain_used_elsewhere", "daily_limit_reached"] as const) expect(EVALUATION_REFUSAL[reason].length).toBeGreaterThan(20);
  });

  it("keeps evaluation and referral credit readable in history but never for sale", () => {
    for (const sku of [EVALUATION.sku, "referral_credit", "switch_credit", "ai_credits_bonus", "invoice_credit"]) {
      const addOn = findAddOn(sku);
      expect(addOn?.priceCents).toBe(0);
      expect(isOfferedAddOn(addOn!)).toBe(false);
    }
    expect(isOfferedAddOn(findAddOn("ai_credits_medium")!)).toBe(true);
  });
});
