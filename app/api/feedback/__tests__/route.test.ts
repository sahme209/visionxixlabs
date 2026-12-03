import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const allowAttempt = vi.fn();
const captureFeedback = vi.fn();

vi.mock("@/lib/security/durableRateLimit", () => ({ FEEDBACK_LIMIT: { scope: "feedback", max: 20, windowSeconds: 3600 }, allowAttempt: (...a: unknown[]) => allowAttempt(...a) }));
vi.mock("@/lib/feedback/feedbackStore", () => ({ captureFeedback: (...a: unknown[]) => captureFeedback(...a), isFeedbackSentiment: (s: string) => ["happy", "neutral", "frustrated"].includes(s) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => null }));

import { POST } from "../route";

function request() {
  return new NextRequest("https://visionxixlabs.com/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "203.0.113.9" },
    body: JSON.stringify({ sentiment: "happy", message: "Nice" }),
  });
}

describe("POST /api/feedback rate limit", () => {
  beforeEach(() => { allowAttempt.mockReset(); captureFeedback.mockReset(); captureFeedback.mockResolvedValue({ stored: true }); });

  it("stores feedback while under the limit", async () => {
    allowAttempt.mockResolvedValue(true);
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(captureFeedback).toHaveBeenCalledTimes(1);
    expect(allowAttempt.mock.calls[0][0]).toMatchObject({ scope: "feedback" });
  });

  it("refuses with 429 and stores nothing once the limit is reached", async () => {
    allowAttempt.mockResolvedValue(false);
    const res = await POST(request());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("600");
    expect(captureFeedback).not.toHaveBeenCalled();
  });
});
