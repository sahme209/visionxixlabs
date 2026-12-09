// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { RevenueAtRiskView } from "../RevenueAtRisk";
import { revenueAtRisk } from "@/lib/founder/revenueAtRisk";
import type { CustomerRow } from "@/lib/founder/customerList";
afterEach(cleanup);

const NOW = new Date("2026-12-09T00:00:00.000Z");
const row = (id: string, o: Partial<CustomerRow>): CustomerRow => ({
  organizationId: id, score: 100, band: "healthy", reasons: [], paying: true, tier: "pro", lastActiveAt: "2026-12-08T00:00:00.000Z", deployments30: 5, aiCalls30: 5, members: 2,
  createdAt: "2026-01-01T00:00:00.000Z", planStatus: "active", paid12mCents: 10_000, ...o,
});

describe("RevenueAtRiskView", () => {
  it("shows the total, links each sign to its list and the largest account to its page, and says it is not a forecast", () => {
    render(createElement(RevenueAtRiskView, { data: revenueAtRisk([row("org_acme_abc123", { reasons: ["Set to cancel"], paid12mCents: 123_400 }), row("org_ok_def456", {})], NOW) }));
    const s = screen.getByRole("region", { name: "Revenue at risk" });
    expect(within(s).getAllByText("$1,234").length).toBeGreaterThan(1);
    expect(within(s).getByText(/Together they paid \$1,234 in the last 12 months, 93% of paying revenue/)).toBeTruthy();
    expect(within(s).getByRole("link", { name: "Set to cancel" }).getAttribute("href")).toBe("/founder/workspaces?filter=at_risk&sort=paid");
    expect(within(s).getByRole("link", { name: "Workspace …abc123" }).getAttribute("href")).toBe("/founder/workspaces/org_acme_abc123");
    expect(within(s).getByText(/It is not a forecast/)).toBeTruthy();
  });

  it("shows only the sentence when nothing is at risk, and nothing when the list could not be read", () => {
    const { container } = render(createElement(RevenueAtRiskView, { data: revenueAtRisk([row("org_ok", {})], NOW) }));
    expect(screen.getByText("No paying workspace shows a sign of leaving right now.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    expect(render(createElement(RevenueAtRiskView, { data: null })).container.innerHTML).toBe("");
    void container;
  });
  it("links stopped-feature accounts to their list, and says when feature use was not read", () => {
    const stopped = { label: "V19 Flags", prev30: 4, lastAt: "2026-10-20T00:00:00.000Z" };
    render(createElement(RevenueAtRiskView, { data: revenueAtRisk([row("org_s", { stoppedFeature: stopped })], NOW, 5, true) }));
    expect(screen.getByRole("link", { name: "Paying, stopped a feature" }).getAttribute("href")).toBe("/founder/workspaces?filter=feature_stopped&sort=paid");
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    render(createElement(RevenueAtRiskView, { data: revenueAtRisk([row("org_ok", {})], NOW, 5, false) }));
    expect(screen.getByRole("status").textContent).toContain("Feature use could not be read right now");
  });
});
