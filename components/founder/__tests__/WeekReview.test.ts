// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { WeekReviewView } from "../WeekReview";
import { weekReview, type WeekCounts } from "@/lib/founder/weekReview";
afterEach(cleanup);

const zero: WeekCounts = { newWorkspaces: 0, activeWorkspaces: 0, firstTimePayers: 0, netCents: 0, refundedCents: 0, deployments: 0, failedDeployments: 0, aiCalls: 0, supportConversations: 0, passedToYou: 0, incidentsOpened: 0, automaticActions: 0, accountsReached: 0 };

describe("WeekReviewView", () => {
  it("shows highlights and grouped tables with links to the detail pages", () => {
    render(createElement(WeekReviewView, { review: weekReview({ ...zero, netCents: 30_000, newWorkspaces: 3 }, { ...zero, netCents: 10_000 }, new Date("2026-12-03T12:00:00Z")) }));
    expect(screen.getByText("Net money in was $300, up from $100.")).toBeTruthy();
    const money = screen.getByRole("region", { name: "Money" });
    expect(within(money).getByRole("link", { name: "Net money in" }).getAttribute("href")).toBe("/founder/money");
    expect(within(money).getByText("+200%")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Customers" })).getByText("New this week")).toBeTruthy();
  });

  it("shows feature use by workspaces, names unread features and adds clear moves to In short", () => {
    const review = weekReview(zero, zero, new Date("2026-12-03T12:00:00Z"));
    const features = { rows: [{ id: "secrets" as const, label: "V19 Secrets", read: true, thisWeek: 3, lastWeek: 1 }, { id: "flags" as const, label: "V19 Flags", read: false, thisWeek: 0, lastWeek: 0 }], quiet: ["Merge queue"], highlights: ["V19 Secrets was used by 3 workspaces, up from 1."] };
    render(createElement(WeekReviewView, { review, features }));
    const section = screen.getByRole("region", { name: "Features used" });
    expect(within(section).getByText("+2")).toBeTruthy();
    expect(within(section).getByText("Not read")).toBeTruthy();
    expect(within(section).getByText(/Merge queue/)).toBeTruthy();
    expect(within(section).getByRole("link", { name: "30-day adoption" }).getAttribute("href")).toBe("/founder/usage");
    expect(screen.getByText("V19 Secrets was used by 3 workspaces, up from 1.")).toBeTruthy();
  });

  it("says when feature use could not be read", () => {
    render(createElement(WeekReviewView, { review: weekReview(zero, zero, new Date("2026-12-03T12:00:00Z")), features: null }));
    expect(within(screen.getByRole("region", { name: "Features used" })).getByRole("status").textContent).toContain("could not be read");
  });

  it("says when the week could not be read", () => {
    render(createElement(WeekReviewView, { review: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
  });
});
