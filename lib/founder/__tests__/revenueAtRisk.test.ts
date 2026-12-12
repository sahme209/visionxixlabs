import { describe, expect, it } from "vitest";
import type { CustomerRow } from "../customerList";
import { revenueAtRisk, riskSign } from "../revenueAtRisk";

const NOW = new Date("2026-12-09T00:00:00.000Z");
const active = "2026-12-08T00:00:00.000Z";
const row = (id: string, o: Partial<CustomerRow>): CustomerRow => ({
  organizationId: id, score: 100, band: "healthy", reasons: [], paying: true, tier: "pro", lastActiveAt: active, deployments30: 5, aiCalls30: 5, members: 2,
  createdAt: "2026-01-01T00:00:00.000Z", planStatus: "active", paid12mCents: 10_000, ...o,
});

describe("revenueAtRisk", () => {
  it("counts each paying workspace once under its strongest sign, largest first", () => {
    const rows = [
      row("org_pastdue", { planStatus: "past_due", reasons: ["Card payment failed", "Set to cancel"], paid12mCents: 20_000 }),
      row("org_cancel", { reasons: ["Set to cancel"], paid12mCents: 50_000 }),
      row("org_quiet", { lastActiveAt: "2026-11-01T00:00:00.000Z", paid12mCents: 5_000 }),
      row("org_falling", { activity: { recent: 5, prior: 40 }, paid12mCents: 15_000 }),
      row("org_ok", { paid12mCents: 10_000 }),
      row("org_free", { paying: false, tier: "free", planStatus: null, lastActiveAt: null, paid12mCents: 0 }),
    ];
    const r = revenueAtRisk(rows, NOW, 3);
    expect(r.payingCents).toBe(100_000);
    expect(r.atRiskCents).toBe(90_000);
    expect(r.sharePct).toBe(90);
    expect(r.groups).toEqual([
      { sign: "payment_failed", workspaces: 1, paid12mCents: 20_000 },
      { sign: "cancelling", workspaces: 1, paid12mCents: 50_000 },
      { sign: "gone_quiet", workspaces: 1, paid12mCents: 5_000 },
      { sign: "usage_falling", workspaces: 1, paid12mCents: 15_000 },
    ]);
    expect(r.largest.map((a) => a.organizationId)).toEqual(["org_cancel", "org_pastdue", "org_falling"]);
    expect(r.headline).toBe("4 paying workspaces show a sign of leaving. Together they paid $900 in the last 12 months, 90% of paying revenue.");
  });

  it("says plainly when nothing is at risk or nobody pays", () => {
    expect(revenueAtRisk([row("org_ok", {})], NOW)).toMatchObject({ atRiskCents: 0, groups: [], headline: "No paying workspace shows a sign of leaving right now." });
    expect(revenueAtRisk([], NOW)).toMatchObject({ sharePct: null, headline: "No paying workspace yet, so no revenue is at risk." });
  });

  it("leaves out the share when paying accounts paid nothing yet, and ignores bad amounts", () => {
    const r = revenueAtRisk([row("org_cancel", { reasons: ["Set to cancel"], paid12mCents: Number.NaN })], NOW);
    expect(r).toMatchObject({ atRiskCents: 0, sharePct: null });
    expect(r.headline).toBe("1 paying workspace shows a sign of leaving. Together they paid $0 in the last 12 months.");
  });

  it("does not flag a free workspace or a healthy payer", () => {
    expect(riskSign(row("x", { paying: false, planStatus: "past_due" }), NOW)).toBeNull();
    expect(riskSign(row("x", {}), NOW)).toBeNull();
  });
  it("counts a paying account that stopped a feature last, and says when feature use was not read", () => {
    const stopped = { label: "V19 Secrets", prev30: 6, lastAt: "2026-10-20T00:00:00.000Z" };
    const rows = [
      row("org_stopped", { stoppedFeature: stopped, paid12mCents: 30_000 }),
      row("org_falling_and_stopped", { activity: { recent: 5, prior: 40 }, stoppedFeature: stopped, paid12mCents: 10_000 }),
      row("org_quiet_stopped", { lastActiveAt: "2026-11-01T00:00:00.000Z", stoppedFeature: stopped, paid12mCents: 5_000 }),
    ];
    expect(riskSign(rows[0]!, NOW)).toBe("feature_stopped");
    const r = revenueAtRisk(rows, NOW, 5, true);
    expect(r.groups).toEqual([
      { sign: "gone_quiet", workspaces: 1, paid12mCents: 5_000 },
      { sign: "usage_falling", workspaces: 1, paid12mCents: 10_000 },
      { sign: "feature_stopped", workspaces: 1, paid12mCents: 30_000 },
    ]);
    expect(r.featuresRead).toBe(true);
    expect(revenueAtRisk([row("org_ok", {})], NOW).featuresRead).toBe(false);
  });
});
