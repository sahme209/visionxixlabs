// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { BusinessOverview } from "../BusinessOverview";
import type { BusinessOverview as Data } from "@/lib/founder/founderBusiness";
afterEach(cleanup);

const data: Data = {
  generatedAt: new Date().toISOString(),
  revenue: { last30Cents: 6000, previous30Cents: 0, changePct: null, monthToDateCents: 6000, mrrListCents: 8700, paidWorkspaces: 1, bySource: [{ source: "AI credits and add-ons", cents: 6000 }], daily: [{ day: "2026-11-26", value: 1000 }, { day: "2026-11-27", value: 5000 }], topWorkspaces: [{ label: "Workspace …11b630", cents: 6000 }] },
  customers: { workspaces: 2, new30: 2, signupsWeekly: [{ week: "2026-11-20", count: 2 }], funnel: { steps: [{ label: "Workspaces", count: 2, pct: 100 }, { label: "Connected a repository", count: 1, pct: 50 }, { label: "Ran a deployment", count: 1, pct: 50 }, { label: "Active in the last 7 days", count: 1, pct: 50 }] }, atRisk: [{ label: "Workspace …abc123", reason: "Payment past due" }], retention: [{ cohortWeek: "2026-11-20", size: 2, retained: [100, 50, null] }], signupSources: [{ channel: "hacker_news", label: "Hacker News", count: 2 }], audiences: { personal: { steps: [{ label: "Workspaces", count: 1, pct: 100 }, { label: "Invited a teammate", count: 0, pct: 0 }] }, company: { steps: [{ label: "Workspaces", count: 1, pct: 100 }, { label: "Invited a teammate", count: 1, pct: 100 }] }, unknown: 0, personalNew30: 1, companyNew30: 1 } },
  ai: { calls30: 40, costCents: 140, billedCents: 260, marginPct: 46, byModel: [{ model: "anthropic/claude-sonnet-5.5", calls: 20, costCents: 60, billedCents: 122, marginPct: 51 }], byKind: [{ kind: "ai_invocation", calls: 26 }], topWorkspaces: [{ label: "Workspace …a1", calls: 12, billedCents: 150, costCents: 100, marginPct: 33 }], pendingAgentRequests: 2 },
  product: null,
  support: { unanswered30: 4, unansweredDaily: [{ day: "2026-11-27", value: 1 }], topUnanswered: [{ topic: "connect gitlab", example: "How do I connect GitLab?", count: 3 }], leads30: 0, leadsBySource: [] },
  enterprise: { uptime30Percent: 99.86, uncheckedHours30: 1, openStatusIncidents: 0, ssoWorkspaces: 2, scimWorkspaces: 1, enterpriseAccounts: 1, enterpriseWorkspaces: 3, chatApprovers: 4, chatChannels: 1 },
};

describe("BusinessOverview", () => {
  it("shows the headline numbers, agent proposals and every section", () => {
    render(createElement(BusinessOverview, { data, autopilot: { paused: false, runs: [{ version: 4, summary: "Autopilot: marked 1 step live.", createdAt: new Date().toISOString() }] } }));
    expect(screen.getAllByText("$60.00").length).toBeGreaterThan(0);
    expect(screen.getByText("$87.00/mo")).toBeTruthy();
    expect(screen.getByText("46%")).toBeTruthy();
    expect(screen.getByText("$3,000,000 – $8,000,000")).toBeTruthy();
    expect(screen.getByText(/Reach \$1M a year in revenue/)).toBeTruthy();
    const agents = screen.getByRole("region", { name: "Agents running the company" });
    expect(within(agents).getByText('Answer: "How do I connect GitLab?"')).toBeTruthy();
    expect(within(agents).getByText("Follow up with Workspace …abc123")).toBeTruthy();
    expect(within(agents).getByText("Autopilot: marked 1 step live.")).toBeTruthy();
    expect(within(agents).getByText(/2 customer agent requests are waiting/)).toBeTruthy();
    expect(screen.getByRole("img", { name: "Revenue per day, last 30 days: $60.00 in total" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Product feedback" })).getByRole("status").textContent).toContain("could not be read");
    const retention = screen.getByRole("table", { name: "Share of each weekly signup cohort active in each following week" });
    expect(retention.textContent).toContain("11-20");
    expect(retention.textContent).toContain("50%");
    expect(screen.getByRole("list", { name: "Personal workspace funnel" }).textContent).toContain("Invited a teammate");
    expect(screen.getByRole("list", { name: "Company workspace funnel" }).textContent).toContain("100%");
    expect(screen.getByText(/New in 30 days: 1 personal, 1 company\./)).toBeTruthy();
  });
  it("shows the path to the $2B goal from recorded revenue", () => {
    render(createElement(BusinessOverview, { data, autopilot: { paused: false, runs: [] } }));
    const g = screen.getByRole("region", { name: "Path to a $2B company" });
    expect(g.textContent).toContain("$1,764");
    expect(g.textContent).toContain("Not enough history");
    expect(g.textContent).toContain("$147 a month per paying workspace");
    expect(within(g).getAllByText("not at the current pace").length).toBe(4);
  });
  it("says when the autopilot is paused", () => {
    render(createElement(BusinessOverview, { data, autopilot: { paused: true, runs: [] } }));
    expect(screen.getByText(/The autopilot is paused/)).toBeTruthy();
  });
  it("shows enterprise readiness and uptime, and says so when they cannot be read", () => {
    render(createElement(BusinessOverview, { data, autopilot: null }));
    const e = screen.getByRole("region", { name: "Enterprise and reliability" });
    expect(e.textContent).toContain("99.86%");
    expect(e.textContent).toContain("1 hours not checked");
    expect(e.textContent).toContain("4 linked approvers · 1 channels");
    cleanup();
    render(createElement(BusinessOverview, { data: { ...data, enterprise: null }, autopilot: null }));
    expect(screen.getByRole("region", { name: "Enterprise and reliability" }).textContent).toMatch(/could not be read/);
  });
  it("shows AI provider cost and margin per workspace", () => {
    render(createElement(BusinessOverview, { data, autopilot: null }));
    const table = screen.getByRole("table", { name: "Most active workspaces by AI calls" });
    expect(table.textContent).toContain("Provider cost");
    expect(table.textContent).toContain("33%");
  });
});
