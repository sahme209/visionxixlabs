// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { CustomerListView } from "../CustomerList";
import { customerList, type CustomerRow } from "@/lib/founder/customerList";
afterEach(cleanup);

const r: CustomerRow = { organizationId: "org_acme_abc123", score: 40, band: "at_risk", reasons: ["Card payment failed"], paying: true, tier: "pro", lastActiveAt: null, deployments30: 0, aiCalls30: 0, members: 3, createdAt: "2026-06-01T00:00:00.000Z", planStatus: "past_due", paid12mCents: 123_400 };

describe("CustomerListView", () => {
  it("lists workspaces with health, plan and money, and keeps the sort when filtering", () => {
    render(createElement(CustomerListView, { list: customerList([r], "all", "paid") }));
    const table = screen.getByRole("table");
    expect(within(table).getByRole("link", { name: "Workspace …abc123" }).getAttribute("href")).toBe("/founder/workspaces/org_acme_abc123");
    expect(within(table).getByText("At risk · 40").getAttribute("title")).toBe("Card payment failed");
    expect(within(table).getByText(/\(payment failed\)/)).toBeTruthy();
    expect(within(table).getByText("$1,234")).toBeTruthy();
    const filters = screen.getByRole("navigation", { name: "Filter" });
    expect(within(filters).getByRole("link", { name: /^Paying \d/ }).getAttribute("href")).toBe("/founder/workspaces?filter=paying&sort=paid");
    expect(within(screen.getByRole("navigation", { name: "Sort" })).getByRole("link", { name: "Paid most" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "Download CSV" }).getAttribute("href")).toBe("/api/founder/workspaces-csv?sort=paid");
  });

  it("marks paying workspaces whose use fell and says it is a reason to ask, not proof", () => {
    const now = new Date("2026-12-05T00:00:00.000Z");
    const falling = { ...r, planStatus: "active", lastActiveAt: "2026-12-04T00:00:00.000Z", activity: { recent: 9, prior: 45 } };
    render(createElement(CustomerListView, { list: customerList([falling], "usage_falling", "attention", 200, now) }));
    const badge = within(screen.getByRole("table")).getByText("use down 80%");
    expect(badge.getAttribute("title")).toBe("Use down 80% (45 → 9 events, last 4 weeks vs the 4 before)");
    expect(screen.getByText(/not proof they are leaving/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "the ones that paid most" }).getAttribute("href")).toBe("/founder/workspaces?filter=usage_falling&sort=paid");
  });

  it("marks paying workspaces that went quiet and explains what to do", () => {
    render(createElement(CustomerListView, { list: customerList([r, { ...r, organizationId: "org_busy_def456", lastActiveAt: "2026-12-04T00:00:00.000Z" }], "gone_quiet", "attention", 200, new Date("2026-12-05T00:00:00.000Z")) }));
    expect(within(screen.getByRole("table")).getByText("never used")).toBeTruthy();
    expect(screen.queryByText("Workspace …def456")).toBeNull();
    expect(screen.getByRole("link", { name: "the ones that paid most" }).getAttribute("href")).toBe("/founder/workspaces?filter=gone_quiet&sort=paid");
  });

  it("says when the list could not be read or nothing matches", () => {
    render(createElement(CustomerListView, { list: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
    cleanup();
    render(createElement(CustomerListView, { list: customerList([r], "trial", "attention") }));
    expect(screen.getByText("No workspace matches this filter.")).toBeTruthy();
  });
  it("tags a free workspace with the feature it used most, and leaves payers untagged", () => {
    const now = new Date("2026-12-05T00:00:00.000Z");
    const free: CustomerRow = { ...r, organizationId: "org_free_aaa111", band: "healthy", score: 90, reasons: [], paying: false, tier: null, planStatus: null, paid12mCents: 0, lastActiveAt: "2026-12-04T00:00:00.000Z", topFeature: { label: "V19 Secrets", last30: 12 } };
    const payer: CustomerRow = { ...free, organizationId: "org_pay_bbb222", paying: true, tier: "pro", planStatus: "active" };
    render(createElement(CustomerListView, { list: customerList([free, payer], "all", "attention", 200, now, true) }));
    const tags = within(screen.getByRole("table")).getAllByText("uses V19 Secrets");
    expect(tags).toHaveLength(1);
    expect(tags[0].getAttribute("title")).toBe("12 uses in the last 30 days");
  });
  it("marks a payer that stopped a feature, and says unknown rather than none when feature use was not read", () => {
    const now = new Date("2026-12-05T00:00:00.000Z");
    const stopped: CustomerRow = { ...r, planStatus: "active", lastActiveAt: "2026-12-04T00:00:00.000Z", stoppedFeature: { label: "V19 Flags", prev30: 4, lastAt: "2026-10-30T00:00:00.000Z" } };
    render(createElement(CustomerListView, { list: customerList([stopped], "feature_stopped", "attention", 200, now, true) }));
    expect(within(screen.getByRole("table")).getByText("stopped V19 Flags").getAttribute("title")).toBe("4 uses in the 30 days before, none in the last 30");
    expect(screen.getByText(/not proof they are leaving/)).toBeTruthy();
    cleanup();
    render(createElement(CustomerListView, { list: customerList([r], "feature_stopped", "attention", 200, now, false) }));
    expect(screen.getByRole("status").textContent).toContain("Feature use could not be read right now");
    expect(within(screen.getByRole("navigation", { name: "Filter" })).getByRole("link", { name: /^Paying, stopped a feature \?/ })).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
