import { describe, expect, it } from "vitest";
import { canRollBackTo, previousGoodRelease, releaseTrack, trackOutcome, type RollbackCandidate } from "../hostingDisplay";

const t0 = Date.parse("2026-12-07T00:00:00Z");
const at = (h: number) => new Date(t0 + h * 3600_000).toISOString();

describe("trackOutcome", () => {
  it("names each release by what it is now", () => {
    expect(trackOutcome({ id: "a", createdAt: at(0), status: "healthy", current: true })).toBe("live");
    expect(trackOutcome({ id: "a", createdAt: at(0), status: "superseded", current: false })).toBe("replaced");
    expect(trackOutcome({ id: "a", createdAt: at(0), status: "failed", current: false })).toBe("failed");
    expect(trackOutcome({ id: "a", createdAt: at(0), status: "superseded", current: false, canaryState: "rolled_back" })).toBe("rolled_back");
    expect(trackOutcome({ id: "a", createdAt: at(0), status: "healthy", current: false, canaryState: "running" })).toBe("rolling");
    expect(trackOutcome({ id: "a", createdAt: at(0), status: "building", current: false })).toBe("working");
  });
});

describe("releaseTrack", () => {
  it("is empty with no releases", () => {
    expect(releaseTrack([], t0)).toEqual({ marks: [], from: null });
  });

  it("places releases from the oldest shown (0) towards now (100), oldest first", () => {
    const { marks, from } = releaseTrack([
      { id: "new", createdAt: at(10), status: "healthy", current: true },
      { id: "old", createdAt: at(0), status: "superseded", current: false },
      { id: "mid", createdAt: at(5), status: "failed", current: false },
    ], t0 + 20 * 3600_000);
    expect(from).toBe(t0);
    expect(marks.map((m) => [m.id, m.x, m.outcome])).toEqual([["old", 0, "replaced"], ["mid", 25, "failed"], ["new", 50, "live"]]);
  });

  it("keeps marks apart and inside the line when deploys come in a burst", () => {
    const burst = [0, 1, 2, 3].map((i) => ({ id: `r${i}`, createdAt: new Date(t0 + 100 * 3600_000 + i * 1000).toISOString(), status: "superseded", current: false }));
    const { marks } = releaseTrack([{ id: "first", createdAt: at(0), status: "superseded", current: false }, ...burst], t0 + 100 * 3600_000 + 4000);
    const xs = marks.map((m) => m.x);
    expect(xs[xs.length - 1]).toBeLessThanOrEqual(100);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(3.9);
    expect(marks.map((m) => m.id)).toEqual(["first", "r0", "r1", "r2", "r3"]);
  });

  it("shows only the newest releases", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, createdAt: at(i), status: "superseded", current: false }));
    const { marks } = releaseTrack(many, t0 + 40 * 3600_000, 16);
    expect(marks).toHaveLength(16);
    expect(marks[0].id).toBe("r14");
  });
});

describe("instant rollback", () => {
  const rel = (over: Partial<RollbackCandidate> = {}): RollbackCandidate => ({ id: "r1", environmentId: "prod", status: "superseded", commitSha: "aaa", executionId: "x1", executionConclusion: "success", createdAt: "2026-12-07T10:00:00Z", canary: null, ...over });
  const env = { environmentId: "prod", currentId: "now", currentSha: "zzz", canaryId: null };

  it("goes back to the newest earlier release that served, skipping failures, rollbacks taken back and the same commit", () => {
    const pick = previousGoodRelease([
      rel({ id: "now", status: "healthy", commitSha: "zzz", createdAt: "2026-12-07T12:00:00Z" }),
      rel({ id: "failed", status: "failed", executionConclusion: "failure", createdAt: "2026-12-07T11:50:00Z" }),
      rel({ id: "taken-back", canary: { state: "rolled_back" }, createdAt: "2026-12-07T11:40:00Z" }),
      rel({ id: "same", commitSha: "zzz", createdAt: "2026-12-07T11:30:00Z" }),
      rel({ id: "other-env", environmentId: "stage", createdAt: "2026-12-07T11:20:00Z" }),
      rel({ id: "good", createdAt: "2026-12-07T11:00:00Z" }),
      rel({ id: "older", createdAt: "2026-12-07T09:00:00Z" }),
    ], env);
    expect(pick?.id).toBe("good");
  });

  it("offers nothing when no earlier release can run again", () => {
    expect(previousGoodRelease([rel({ executionId: null }), rel({ id: "now" })], env)).toBeNull();
    expect(canRollBackTo(rel({ status: "building" }), env)).toBe(false);
  });
});
