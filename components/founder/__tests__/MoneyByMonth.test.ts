// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MoneyByMonth } from "../MoneyByMonth";
import { monthlyMoney } from "@/lib/founder/monthlyMoney";
import { revenueMovement } from "@/lib/founder/revenueMovement";
afterEach(cleanup);

const now = new Date("2026-12-15T12:00:00Z");
const money = monthlyMoney([{ source: "credits", at: "2026-11-03T00:00:00Z", cents: 20_000, refundedCents: 0, refundedAt: null, org: "org_a" }], now);

describe("MoneyByMonth", () => {
  it("shows totals, the monthly table and the CSV download", () => {
    render(createElement(MoneyByMonth, { data: { money, testMode: false, capped: false }, currentMonth: "2026-12" }));
    expect(screen.getByRole("link", { name: "Download CSV" }).getAttribute("href")).toBe("/api/founder/money-csv");
    const table = screen.getByRole("table");
    expect(within(table).getByText("Nov 2026")).toBeTruthy();
    expect(within(table).getByText(/so far/)).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();
    // Each month's bar sits in a full-height column; without it the percentage heights collapse to nothing.
    const chart = screen.getByRole("region", { name: "Last 12 months" }).querySelector('[aria-hidden="true"]')!;
    for (const col of Array.from(chart.children)) expect(col.className).toContain("h-full");
  });

  it("warns in test mode and says when payments could not be read", () => {
    render(createElement(MoneyByMonth, { data: { money, testMode: true, capped: true }, currentMonth: "2026-12" }));
    expect(screen.getByRole("note").textContent).toContain("test mode");
    expect(screen.getByText(/oldest may be missing/)).toBeTruthy();
    cleanup();
    render(createElement(MoneyByMonth, { data: null, currentMonth: "2026-12" }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
    expect(screen.queryByRole("link", { name: "Download CSV" })).toBeNull();
  });
  it("shows where the change came from, with the largest customer's share", () => {
    const payments = [{ source: "credits" as const, at: "2026-11-03T00:00:00Z", cents: 20_000, refundedCents: 0, refundedAt: null, org: "org_a" }];
    render(createElement(MoneyByMonth, { data: { money, movement: revenueMovement(payments, now), testMode: false, capped: false }, currentMonth: "2026-12" }));
    const mv = screen.getByRole("region", { name: "Where the change came from" });
    expect(within(mv).getAllByText("100%")).toHaveLength(2);
    expect(within(mv).getByText(/Over 30%/)).toBeTruthy();
    const nov = within(mv).getByRole("row", { name: /Nov 2026/ });
    expect(nov.textContent).toContain("$200.00");
  });
});
