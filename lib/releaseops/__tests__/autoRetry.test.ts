import { describe, expect, it } from "vitest";
import { autoRetryDecision, autoRetryLimit } from "../autoRetry";

const now = new Date("2026-12-01T10:00:00Z");
const base = { limit: 2, attempts: 0, conclusion: "failure" as string | null, workflowRunId: "99" as string | null, createdAt: new Date("2026-12-01T09:00:00Z"), now };

describe("autoRetryLimit", () => {
  it("reads auto-retry:N, capped at 3", () => {
    expect(autoRetryLimit([])).toBe(0);
    expect(autoRetryLimit(null)).toBe(0);
    expect(autoRetryLimit(["prod", "auto-retry:2"])).toBe(2);
    expect(autoRetryLimit(["auto-retry:9"])).toBe(3);
  });
  it("never adds retries from a malformed or conflicting tag", () => {
    expect(autoRetryLimit(["auto-retry:two"])).toBe(0);
    expect(autoRetryLimit(["auto-retry:12"])).toBe(0);
    expect(autoRetryLimit(["auto-retry:3", "auto-retry:1"])).toBe(1);
    expect(autoRetryLimit(["auto-retry:3", "auto-retry:x"])).toBe(0);
  });
});

describe("autoRetryDecision", () => {
  it("retries a failure or timeout while attempts remain", () => {
    expect(autoRetryDecision(base)).toEqual({ retry: true, attempt: 1 });
    expect(autoRetryDecision({ ...base, conclusion: "timed_out", attempts: 1 })).toEqual({ retry: true, attempt: 2 });
  });
  it("stops at the limit", () => {
    expect(autoRetryDecision({ ...base, attempts: 2 })).toEqual({ retry: false, reason: "limit_reached" });
  });
  it("is off without the tag", () => {
    expect(autoRetryDecision({ ...base, limit: 0 })).toEqual({ retry: false, reason: "not_enabled" });
  });
  it("never retries a wrong-commit, cancelled or successful run", () => {
    for (const conclusion of ["source_mismatch", "cancelled", "success", "action_required", null]) {
      expect(autoRetryDecision({ ...base, conclusion })).toEqual({ retry: false, reason: "not_retryable" });
    }
  });
  it("needs a tracked run inside the 24-hour window", () => {
    expect(autoRetryDecision({ ...base, workflowRunId: null })).toEqual({ retry: false, reason: "not_tracked" });
    expect(autoRetryDecision({ ...base, createdAt: new Date("2026-11-29T00:00:00Z") })).toEqual({ retry: false, reason: "retry_window_passed" });
  });
});
