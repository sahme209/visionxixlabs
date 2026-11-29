import { describe, expect, it } from "vitest";
import { boundCommitTime } from "../commitLeadTime";

const sha = "a".repeat(40);
const base = { sourceCommitSha: sha, observedHeadSha: sha, observedHeadCommitAt: "2026-11-20T09:00:00Z", runCreatedAt: "2026-11-20T10:00:00Z" };

describe("boundCommitTime", () => {
  it("records the commit time of the exact dispatched commit", () => {
    expect(boundCommitTime(base)?.toISOString()).toBe("2026-11-20T09:00:00.000Z");
    expect(boundCommitTime({ ...base, observedHeadCommitAt: "2026-11-20T04:00:00-05:00" })?.toISOString()).toBe("2026-11-20T09:00:00.000Z");
  });
  it("refuses a run that built a different or unknown commit", () => {
    expect(boundCommitTime({ ...base, observedHeadSha: "b".repeat(40) })).toBeNull();
    expect(boundCommitTime({ ...base, observedHeadSha: null })).toBeNull();
    expect(boundCommitTime({ ...base, sourceCommitSha: null, observedHeadSha: null })).toBeNull();
    expect(boundCommitTime({ ...base, sourceCommitSha: "abc", observedHeadSha: "abc" })).toBeNull();
  });
  it("refuses missing, malformed or future commit times", () => {
    expect(boundCommitTime({ ...base, observedHeadCommitAt: null })).toBeNull();
    expect(boundCommitTime({ ...base, observedHeadCommitAt: "yesterday" })).toBeNull();
    expect(boundCommitTime({ ...base, observedHeadCommitAt: "2026-11-20T11:00:00Z" })).toBeNull();
  });
});
