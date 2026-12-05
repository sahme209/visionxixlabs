// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { FeedbackReviewView } from "../FeedbackReview";
import { feedbackReview } from "@/lib/founder/feedbackReview";
afterEach(cleanup);

const now = new Date("2026-12-05T12:00:00Z");

describe("FeedbackReviewView", () => {
  it("shows mood, pages, themes and messages with workspace links and filters", () => {
    const f = feedbackReview([
      { id: "1", org: "org_acme_abc123", email: "dev@acme.test", sentiment: "frustrated", page: "/dashboard/deploy", message: "Approval emails never arrive", at: "2026-12-04T10:00:00Z" },
      { id: "2", org: null, email: null, sentiment: "frustrated", page: "/dashboard/deploy", message: "approval stuck again", at: "2026-12-03T10:00:00Z" },
    ], now, "frustrated");
    render(createElement(FeedbackReviewView, { data: f }));
    expect(screen.getByRole("heading", { level: 1, name: "Customer feedback" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Words that keep coming back" })).getByText("approval")).toBeTruthy();
    const messages = screen.getByRole("region", { name: "Messages" });
    expect(within(messages).getByRole("link", { name: "Workspace …abc123" }).getAttribute("href")).toBe("/founder/workspaces/org_acme_abc123");
    expect(within(messages).getByRole("link", { name: "dev@acme.test" }).getAttribute("href")).toBe("mailto:dev@acme.test");
    expect(within(messages).getByText("No workspace")).toBeTruthy();
    const filters = screen.getByRole("navigation", { name: "Filter" });
    expect(within(filters).getByRole("link", { name: /Frustrated/ }).getAttribute("aria-current")).toBe("true");
    expect(within(filters).getByRole("link", { name: /Happy/ }).getAttribute("href")).toBe("/founder/feedback?sentiment=happy");
  });

  it("says when feedback could not be read or there is none", () => {
    render(createElement(FeedbackReviewView, { data: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
    cleanup();
    render(createElement(FeedbackReviewView, { data: feedbackReview([], now), capped: true }));
    expect(screen.getByText("No message matches this filter.")).toBeTruthy();
    expect(screen.getByRole("note").textContent).toContain("5,000");
  });
});
