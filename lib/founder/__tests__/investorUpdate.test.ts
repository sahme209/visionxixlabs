import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { investorUpdate, weekOneRetention } from "../investorUpdate";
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
