import { describe, expect, it } from "vitest";
import { feedbackReview, normalizeSentiment, pageGroup, parseSentiment, type FeedbackItem } from "../feedbackReview";

const now = new Date("2026-12-05T12:00:00Z"); // a Saturday; its week starts Monday 2026-11-30
const fb = (id: string, sentiment: string, at: string, message: string, page: string | null = "/dashboard"): FeedbackItem => ({ id, org: "org_a", email: null, sentiment, page, message, at });

describe("feedbackReview", () => {
  const rows = [
    fb("1", "frustrated", "2026-12-04T10:00:00Z", "The deploy button is slow and the deploy log is empty", "/dashboard/runs/run_abc123"),
    fb("2", "negative", "2026-12-01T10:00:00Z", "Deploy keeps failing, log shows nothing", "/dashboard/runs/run_def456?tab=log"),
    fb("3", "happy", "2026-11-20T10:00:00Z", "Love the approvals"),
    fb("4", "meh", "2026-11-25T10:00:00Z", "ok"),
  ];

  it("counts sentiment, including older names, and buckets weeks from Monday", () => {
    const f = feedbackReview(rows, now);
    expect(f.counts).toEqual({ happy: 1, neutral: 1, frustrated: 2 });
    expect(f.frustratedShare).toBe(0.5);
    expect(f.weekly).toHaveLength(12);
    expect(f.weekly[11]).toEqual({ week: "2026-11-30", happy: 0, neutral: 0, frustrated: 2 });
    expect(f.weekly[10]).toEqual({ week: "2026-11-23", happy: 0, neutral: 1, frustrated: 0 });
  });

  it("groups pages without ids and finds repeated words in frustrated messages", () => {
    const f = feedbackReview(rows, now);
    expect(f.pages[0]).toEqual({ page: "/dashboard/runs/:id", total: 2, frustrated: 2 });
    expect(f.themes).toEqual([{ word: "deploy", count: 2 }, { word: "log", count: 2 }]);
  });

  it("filters messages, newest first", () => {
    expect(feedbackReview(rows, now, "frustrated").items.map((i) => i.id)).toEqual(["1", "2"]);
    expect(feedbackReview(rows, now, "all", 2)).toMatchObject({ shown: 2, total: 4 });
  });

  it("parses safely and normalises", () => {
    expect(parseSentiment("happy")).toBe("happy");
    expect(parseSentiment("toString")).toBe("all");
    expect(normalizeSentiment("positive")).toBe("happy");
    expect(pageGroup(null)).toBe("Unknown page");
    expect(pageGroup("/")).toBe("/");
    expect(feedbackReview([], now).frustratedShare).toBeNull();
  });
});
