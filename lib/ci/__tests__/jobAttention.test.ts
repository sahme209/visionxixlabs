import { describe, expect, it } from "vitest";
import { jobsNeedingLook, readAtLabel } from "../jobAttention";

const job = (id: string, status: string, createdAt: string, extra: Partial<{ prNumber: number | null; ref: string; name: string }> = {}) =>
  ({ id, owner: "acme", name: extra.name ?? "app", ref: extra.ref ?? "refs/pull/1/merge", prNumber: extra.prNumber === undefined ? 1 : extra.prNumber, status, createdAt });

describe("jobsNeedingLook", () => {
  it("keeps a failure only while it is the newest job of its pull request", () => {
    expect(jobsNeedingLook([job("a", "failed", "2026-12-07T10:00:00Z")]).map(j => j.id)).toEqual(["a"]);
    expect(jobsNeedingLook([job("a", "failed", "2026-12-07T10:00:00Z"), job("b", "succeeded", "2026-12-07T11:00:00Z")])).toEqual([]);
    expect(jobsNeedingLook([job("a", "failed", "2026-12-07T10:00:00Z"), job("b", "running", "2026-12-07T11:00:00Z")])).toEqual([]);
  });

  it("counts timed out jobs, ignores cancelled ones, and keys pushes by branch", () => {
    const rows = jobsNeedingLook([
      job("pr", "timed_out", "2026-12-07T09:00:00Z", { prNumber: 2 }),
      job("main", "failed", "2026-12-07T12:00:00Z", { prNumber: null, ref: "main" }),
      job("dev", "cancelled", "2026-12-07T12:30:00Z", { prNumber: null, ref: "dev" }),
      job("other", "failed", "2026-12-07T08:00:00Z", { prNumber: 2, name: "api" }),
    ]);
    expect(rows.map(j => j.id)).toEqual(["main", "pr", "other"]);
  });
});

describe("readAtLabel", () => {
  it("says how fresh the list is", () => {
    expect(readAtLabel(0, 30_000)).toBe("Updated just now");
    expect(readAtLabel(0, 5 * 60_000)).toBe("Updated 5 min ago");
    expect(readAtLabel(0, 3 * 3_600_000)).toBe("Updated 3 h ago");
  });
});
