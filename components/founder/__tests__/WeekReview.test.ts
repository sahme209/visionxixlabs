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

  it("says when the week could not be read", () => {
    render(createElement(WeekReviewView, { review: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
  });
});
