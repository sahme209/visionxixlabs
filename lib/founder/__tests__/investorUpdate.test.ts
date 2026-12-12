import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { investorUpdate, productUseLines, weekOneRetention } from "../investorUpdate";
import { FEATURES, featureAdoption, type FeatureId, type FeatureUse } from "../featureAdoption";
import type { BusinessOverview } from "../founderBusiness";
import type { FounderOperations } from "../founderOperations";

const now = new Date("2026-12-15T00:00:00Z");
const overview: BusinessOverview = {
  generatedAt: now.toISOString(),
  revenue: { last30Cents: 50_000, previous30Cents: 40_000, changePct: 25, monthToDateCents: 20_000, mrrListCents: 100_000, paidWorkspaces: 3, bySource: [], daily: [], topWorkspaces: [] },
  customers: { workspaces: 40, new30: 12, signupsWeekly: [], funnel: { steps: [{ label: "Workspaces", count: 40, pct: 100 }, { label: "Repo", count: 20, pct: 50 }, { label: "Deploy", count: 10, pct: 25 }, { label: "Active", count: 8, pct: 20 }] }, atRisk: [], retention: [{ cohortWeek: "2026-11-01", size: 3, retained: [100, 50, 20] }, { cohortWeek: "2026-11-08", size: 1, retained: [100, 100, null] }, { cohortWeek: "2026-12-08", size: 5, retained: [100, null, null] }], signupSources: [], audiences: null },
  ai: { calls30: 900, costCents: 100, billedCents: 300, marginPct: 67, byModel: [], byKind: [], topWorkspaces: [], pendingAgentRequests: 0 },
  product: null, support: { unanswered30: 7, unansweredDaily: [], topUnanswered: [], leads30: 2, leadsBySource: [] },
  enterprise: { uptime30Percent: 99.9, uncheckedHours30: 0, openStatusIncidents: 0, ssoWorkspaces: 0, scimWorkspaces: 0, enterpriseAccounts: 0, enterpriseWorkspaces: 0, chatApprovers: 0, chatChannels: 0 },
};
const ops = {
  generatedAt: now.toISOString(), money: { cancellingPlans: 1 }, platform: { deployments7: 33 }, checklist: null,
  customers: { rows: [], bands: { healthy: 0, watch: 0, at_risk: 0, new: 0 }, payingAtRisk: 2 },
  releases: { latest: null, daysSinceLatest: 1, releases30: 2, downloadsAllTime: 140, recent: [{ version: "0.1.31", publishedAt: "2026-12-10T00:00:00Z", url: "", downloads: 4, byPlatform: [] }, { version: "0.1.20", publishedAt: "2026-09-01T00:00:00Z", url: "", downloads: 4, byPlatform: [] }] },
  website: { commit: null, ref: null, deploymentId: null },
} as unknown as FounderOperations;

describe("investorUpdate", () => {
  it("drafts the letter from recorded numbers", () => {
    const u = investorUpdate(overview, ops, now);
    expect(u.subject).toBe("V19 update, December 2026");
    expect(u.missing).toEqual([]);
    expect(u.body).toContain("- Annual run-rate: $18,000");
    expect(u.body).toContain("(+25% on the 30 days before)");
    expect(u.body).toContain("- Workspaces: 40 (+12 in 30 days), 8 active in the last 7 days");
    expect(u.body).toContain("- Week-1 retention of recent signups: 63%");
    expect(u.body).toContain("67% gross margin");
    expect(u.body).toContain("Desktop releases this month: 0.1.31\n");
    expect(u.body).toContain("2 paying workspaces at risk");
    expect(u.body).toContain("1 workspace set to cancel");
  });
  it("uses account signals when they could be read, instead of the coarser health lines", () => {
    const u = investorUpdate(overview, ops, now, {
      atRisk: { payingCents: 100_000, atRiskCents: 35_000, sharePct: 35, groups: [{ sign: "cancelling", workspaces: 1, paid12mCents: 20_000 }, { sign: "usage_falling", workspaces: 2, paid12mCents: 15_000 }], largest: [], headline: "", featuresRead: true },
      grow: { rising: { workspaces: 1, paid12mCents: 9_000, top: [] }, free: { workspaces: 4, top: [] }, headline: "" },
      yearOverYearKept: 1.12,
    });
    expect(u.body).toContain("- Customers paying a year ago now pay 112% of what they did then");
    expect(u.body).toContain("- 3 paying workspaces show a sign of leaving (failed payment, set to cancel, gone quiet, use falling or a feature stopped). Together they paid $350 in the last 12 months, 35% of paying revenue; we are reaching out to each");
    expect(u.body).not.toContain("2 paying workspaces at risk");
    expect(u.body).not.toContain("1 workspace set to cancel");
    expect(u.body).toContain("## Growing\n- 1 paying workspace at least doubled its use over the last 4 weeks\n- 4 free workspaces are in steady weekly use without paying yet");
  });
  it("names the feature most growing workspaces lean on, when one is shared", () => {
    const u = investorUpdate(overview, ops, now, {
      grow: { rising: { workspaces: 1, paid12mCents: 9_000, top: [] }, free: { workspaces: 4, top: [] }, headline: "", leadingFeature: { label: "V19 Flags", workspaces: 3, of: 4 } },
    });
    expect(u.body).toContain("- 4 free workspaces are in steady weekly use without paying yet; these are this month's upgrade conversations\n- V19 Flags is the most used feature for 3 of the 4 growing workspaces with feature use recorded\n");
  });
  it("says nothing unusual when accounts show no sign and leaves Growing out when there is no growth", () => {
    const u = investorUpdate(overview, ops, now, {
      atRisk: { payingCents: 100_000, atRiskCents: 0, sharePct: 0, groups: [], largest: [], headline: "", featuresRead: true },
      grow: { rising: { workspaces: 0, paid12mCents: 0, top: [] }, free: { workspaces: 0, top: [] }, headline: "" },
    });
    expect(u.body).not.toContain("## Growing");
    expect(u.body).not.toContain("most used feature");
    expect(u.body).not.toContain("sign of leaving");
    expect(u.body).not.toContain("a year ago");
  });
  it("labels uptime from when checks began instead of calling a shorter period 30 days", () => {
    expect(investorUpdate(overview, ops, now).body).toContain("- Uptime, 30 days: 99.9%");
    const since = investorUpdate({ ...overview, enterprise: { ...overview.enterprise!, uptime30Since: "2026-11-30" } }, ops, now);
    expect(since.body).toContain("- Uptime, since Nov 30 (when hourly checks began): 99.9%");
  });
  it("leaves out unreadable parts and says so", () => {
    const u = investorUpdate({ ...overview, revenue: null, ai: null, customers: null }, null, now);
    expect(u.missing).toEqual(["revenue", "customers", "AI usage"]);
    expect(u.body).not.toContain("run-rate");
    expect(u.body).toContain("- Nothing unusual this month.".replace("Nothing unusual this month.", "7 questions the in-product assistant could not answer; these become docs and product fixes"));
  });
  it("weights week-1 retention by cohort size and skips cohorts without a week 1", () => {
    expect(weekOneRetention([{ size: 2, retained: [100, 50] }, { size: 2, retained: [100, 100] }, { size: 9, retained: [100, null] }])).toBe(75);
    expect(weekOneRetention([])).toBeNull();
  });
});

describe("product use in the investor update", () => {
  const day = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
  const orgs = (n: number, p = "w") => Array.from({ length: n }, (_, k) => `org_${p}${k}xxxxxx`);
  const adoptionOf = (patch: (u: Record<FeatureId, FeatureUse[] | null>) => void) => {
    const u = Object.fromEntries(FEATURES.map((f) => [f.id, []])) as unknown as Record<FeatureId, FeatureUse[] | null>;
    patch(u);
    return featureAdoption({ uses: u, deployingOrgs: orgs(10) }, now);
  };

  it("names active workspaces and the three most used features with the month before", () => {
    const a = adoptionOf((u) => {
      u.secrets = [...orgs(4).map((org) => ({ org, at: day(2) })), ...orgs(2).map((org) => ({ org, at: day(40) }))];
      u.flags = orgs(3).map((org) => ({ org, at: day(2) }));
      u.batch_runs = [...orgs(2).map((org) => ({ org, at: day(2) })), ...orgs(2).map((org) => ({ org, at: day(40) }))];
      u.preview = orgs(1).map((org) => ({ org, at: day(2) }));
    });
    expect(productUseLines(a)).toEqual([
      "- 10 customer workspaces deployed or used a V19 feature in the last 30 days",
      "- V19 Secrets: used by 4 of them (40%), 2 the month before",
      "- V19 Flags: used by 3 of them (30%), 0 the month before",
      "- V19 Batch runs: used by 2 of them (20%), same as the month before",
    ]);
    const u = investorUpdate(overview, ops, now, { adoption: { adoption: a, capped: false } });
    expect(u.body).toContain("## Product use\n- 10 customer workspaces");
    expect(u.missing).toEqual([]);
  });

  it("leaves the section out and says why when feature use is unread, partly unread or cut off", () => {
    const a = adoptionOf((u) => { u.secrets = orgs(2).map((org) => ({ org, at: day(2) })); u.flags = null; });
    const partly = investorUpdate(overview, ops, now, { adoption: { adoption: a, capped: false } });
    expect(partly.missing).toEqual(["use of 1 feature"]);
    expect(partly.body).toContain("V19 Secrets: used by 2 of them");
    const capped = investorUpdate(overview, ops, now, { adoption: { adoption: a, capped: true } });
    expect(capped.body).not.toContain("## Product use");
    expect(capped.missing).toEqual(["feature use (more records than could be counted in full)"]);
    const none = investorUpdate(overview, ops, now, { adoption: null });
    expect(none.missing).toEqual(["feature use"]);
    expect(investorUpdate(overview, ops, now).body).not.toContain("## Product use");
  });

  it("names the feature paying customers use most, only when paying customers are known", () => {
    const u = Object.fromEntries(FEATURES.map((f) => [f.id, []])) as unknown as Record<FeatureId, FeatureUse[] | null>;
    u.secrets = orgs(4).map((org) => ({ org, at: day(2) }));
    u.flags = orgs(3).map((org) => ({ org, at: day(2) }));
    const known = featureAdoption({ uses: u, deployingOrgs: orgs(10), payingOrgs: orgs(3) }, now);
    expect(productUseLines(known).at(-1)).toBe("- Paying customers use V19 Secrets most: 3 of 3 paying workspaces");
    const unknown = featureAdoption({ uses: u, deployingOrgs: orgs(10), payingOrgs: null }, now);
    expect(productUseLines(unknown).join("\n")).not.toContain("Paying customers");
    const nobody = featureAdoption({ uses: u, deployingOrgs: orgs(10), payingOrgs: [] }, now);
    expect(productUseLines(nobody).join("\n")).not.toContain("Paying customers");
  });

  it("writes nothing when no workspace was active", () => {
    expect(productUseLines(featureAdoption({ uses: Object.fromEntries(FEATURES.map((f) => [f.id, []])) as unknown as Record<FeatureId, FeatureUse[] | null>, deployingOrgs: [] }, now))).toEqual([]);
  });
});
