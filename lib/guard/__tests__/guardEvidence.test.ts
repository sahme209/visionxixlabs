import { describe, expect, it } from "vitest";
import { guardCheckedSummary, guardEvidence, type GuardReport } from "../guardKernel";

const report: GuardReport = {
  verdict: "blocked",
  rules: [
    { rule: "watched", status: "met", why: "checkout is watched.", fix: null },
    { rule: "proven_below", status: "broken", why: "Ran in staging for 12 of the 30 minutes it needs.", fix: "Wait about 18 more minutes." },
    { rule: "no_fire", status: "met", why: "Production is healthy.", fix: null },
    { rule: "someone_on_call", status: "unknown", why: "V19 couldn't read on-call rotations.", fix: "Try again." },
  ],
};

describe("guard evidence (round 6)", () => {
  it("keeps every rule as the guard saw it, without the fix text, and the commit lowercased", () => {
    const e = guardEvidence(report, 45, "A".repeat(40));
    expect(e).toEqual({
      commitSha: "a".repeat(40), soakMinutes: 45,
      rules: [
        { rule: "watched", status: "met", why: "checkout is watched." },
        { rule: "proven_below", status: "broken", why: "Ran in staging for 12 of the 30 minutes it needs." },
        { rule: "no_fire", status: "met", why: "Production is healthy." },
        { rule: "someone_on_call", status: "unknown", why: "V19 couldn't read on-call rotations." },
      ],
    });
  });
  it("records no rules when the report couldn't be built, rather than inventing them", () => {
    expect(guardEvidence(null, 30, "b".repeat(40)).rules).toEqual([]);
  });
  it("says plainly whether all four rules held or it went out as a stated fix", () => {
    expect(guardCheckedSummary("production", "acme/checkout", "c".repeat(40), false)).toBe(`Production guard checked acme/checkout@${"c".repeat(12)} for production: all four rules held`);
    expect(guardCheckedSummary("production", "acme/checkout", "c".repeat(40), true)).toContain("as a stated fix while production was unhealthy");
  });
});
