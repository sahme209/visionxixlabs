import { describe, expect, it } from "vitest";
import { creditRunsOutAt, parseSentRunwayKey, planCreditRunwayNotice } from "../creditRunwayNotice";

const packs = [
  { sku: "ai_credit_50", priceCents: 5000, creditCents: 5000, bonusCents: 0 },
  { sku: "ai_credit_100", priceCents: 10000, creditCents: 10000, bonusCents: 1000 },
];
// Dec 11 noon: 10.5 days in, so 2,100¢ used is 200¢ a day.
const now = new Date("2026-12-11T12:00:00Z");
const none = new Set<string>();

describe("planCreditRunwayNotice", () => {
  it("warns once when the credit runs out within 5 days, with the pack, its price and the free way", () => {
    const n = planCreditRunwayNotice({ usedCents: 2100, leftCents: 600, packs, now }, none)!;
    expect(n.kind).toBe("credit_runs_out_soon");
    expect(n.key).toBe("credit_runs_out_soon:2026-12");
    expect(n.subject).toBe("Your V19 AI credit runs out around 14 Dec");
    expect(n.body).toContain("$50 of credit for $50 covers the rest of the month at this pace");
    expect(n.body).toContain("https://visionxixlabs.com/control/usage-billing?tab=credits");
    expect(n.body).toContain("own AI provider key");
    expect(n.body).toContain("deployments, approvals and everything else keep working");
    expect(planCreditRunwayNotice({ usedCents: 2100, leftCents: 600, packs, now }, new Set([n.key]))).toBeNull();
  });

  it("says nothing while the credit lasts more than 5 days or past the month end", () => {
    expect(planCreditRunwayNotice({ usedCents: 2100, leftCents: 1200, packs, now }, none)).toBeNull();
    expect(planCreditRunwayNotice({ usedCents: 2100, leftCents: 600, packs, now: new Date("2026-12-29T12:00:00Z") }, none)).toBeNull();
  });

  it("says it once when the credit is used up, and never the 'soon' one after that", () => {
    const n = planCreditRunwayNotice({ usedCents: 2100, leftCents: 0, packs, now }, none)!;
    expect(n).toMatchObject({ kind: "credit_used_up", key: "credit_used_up:2026-12", subject: "Your V19 AI credit is used up" });
    expect(n.body).toContain("stops before each paid step");
    expect(n.body).not.toMatch(/out of credits/i);
    expect(planCreditRunwayNotice({ usedCents: 2100, leftCents: 600, packs, now }, new Set(["credit_used_up:2026-12"]))).toBeNull();
  });

  it("never warns a workspace that used nothing this month", () => {
    expect(planCreditRunwayNotice({ usedCents: 0, leftCents: 0, packs, now }, none)).toBeNull();
    expect(creditRunsOutAt(0, 100, now)).toBeNull();
  });

  it("falls back to the plain minimum when no pack is on sale", () => {
    const n = planCreditRunwayNotice({ usedCents: 2100, leftCents: 600, packs: [], now }, none)!;
    expect(n.body).toContain("any amount from $10");
  });
});

describe("parseSentRunwayKey", () => {
  it("reads the audit metadata and ignores junk", () => {
    expect(parseSentRunwayKey({ organizationId: "o", key: "credit_used_up:2026-12" })).toEqual({ organizationId: "o", key: "credit_used_up:2026-12" });
    expect(parseSentRunwayKey(null)).toBeNull();
    expect(parseSentRunwayKey({ organizationId: 1 })).toBeNull();
  });
});
