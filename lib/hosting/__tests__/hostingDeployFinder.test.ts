import { describe, expect, it } from "vitest";
import { EMPTY_FINDER, filterReleases, finderFacets, finderOutcome, finderSummary, isFiltered, parseFinder, writeFinder, type FinderRelease } from "../hostingDeployFinder";

const at = (m: number) => new Date(Date.UTC(2026, 11, 8, 10, m)).toISOString();
const R: FinderRelease[] = [
  { id: "r6", environmentId: "stg", status: "building", commitSha: "aaa1111", branch: "feature/login", createdAt: at(6), triggeredBy: "Samir", commit: { title: "Add passkey sign-in", author: "lee" } },
  { id: "r5", environmentId: "prd", status: "healthy", commitSha: "bbb2222", branch: "main", createdAt: at(5), triggeredBy: "Dana", canary: { state: "running" } },
  { id: "r4", environmentId: "prd", status: "failed", commitSha: "ccc3333", branch: "main", createdAt: at(4), failure: { title: "The build ran out of memory" } },
  { id: "r3", environmentId: "stg", status: "healthy", commitSha: "ddd4444", branch: "main", createdAt: at(3), triggeredBy: "Samir" },
  { id: "r2", environmentId: "prd", status: "healthy", commitSha: "eee5555", branch: "main", createdAt: at(2), triggeredBy: "Dana" },
  { id: "r1", environmentId: "prd", status: "healthy", commitSha: "fff6666", branch: "main", createdAt: at(1), canary: { state: "rolled_back" } },
];
const ctx = { currentIds: new Set(["r3", "r2"]), envNames: new Map([["prd", "Production"], ["stg", "Staging"]]) };

describe("finderOutcome", () => {
  it("names what each deployment is now", () => {
    expect(R.map((r) => finderOutcome(r, ctx))).toEqual(["in_progress", "live", "failed", "live", "live", "failed"]);
    expect(finderOutcome({ ...R[4] }, { ...ctx, currentIds: new Set() })).toBe("replaced");
  });
});

describe("filterReleases", () => {
  it("narrows by environment, outcome and branch together", () => {
    expect(filterReleases(R, { ...EMPTY_FINDER, env: "prd", outcome: "failed" }, ctx).map((r) => r.id)).toEqual(["r4", "r1"]);
    expect(filterReleases(R, { ...EMPTY_FINDER, branch: "feature/login" }, ctx).map((r) => r.id)).toEqual(["r6"]);
  });
  it("searches commit starts, people, environments and failure reasons; every word must match", () => {
    expect(filterReleases(R, { ...EMPTY_FINDER, find: "CCC" }, ctx).map((r) => r.id)).toEqual(["r4"]);
    expect(filterReleases(R, { ...EMPTY_FINDER, find: "333" }, ctx)).toEqual([]);
    expect(filterReleases(R, { ...EMPTY_FINDER, find: "memory" }, ctx).map((r) => r.id)).toEqual(["r4"]);
    expect(filterReleases(R, { ...EMPTY_FINDER, find: "samir staging" }, ctx).map((r) => r.id)).toEqual(["r6", "r3"]);
    expect(filterReleases(R, { ...EMPTY_FINDER, find: "samir production" }, ctx)).toEqual([]);
    expect(filterReleases(R, { ...EMPTY_FINDER, find: "passkey lee" }, ctx).map((r) => r.id)).toEqual(["r6"]);
  });
});

describe("finderFacets", () => {
  it("counts each chip under the other filters", () => {
    const f = finderFacets(R, { ...EMPTY_FINDER, env: "prd" }, ctx, ["stg", "prd"]);
    expect(f.outcomes).toEqual({ all: 4, live: 2, in_progress: 0, failed: 2, replaced: 0 });
    expect(f.environments).toEqual([{ id: "stg", name: "Staging", count: 2 }, { id: "prd", name: "Production", count: 4 }]);
    expect(f.branches).toEqual([{ name: "feature/login", count: 0 }, { name: "main", count: 4 }]);
  });
  it("keeps a chosen branch offered", () => {
    expect(finderFacets(R, { ...EMPTY_FINDER, branch: "old" }, ctx, []).branches.at(-1)).toEqual({ name: "old", count: 0 });
  });
});

describe("finderSummary", () => {
  it("says what is shown, or that nothing matches", () => {
    expect(finderSummary(6, 6, EMPTY_FINDER, ctx)).toBeNull();
    expect(finderSummary(2, 6, { ...EMPTY_FINDER, env: "prd", outcome: "failed" }, ctx)).toBe("Showing 2 of 6: failed deployments in Production.");
    expect(finderSummary(1, 6, { ...EMPTY_FINDER, find: "ccc" }, ctx)).toBe("Showing 1 of 6: deployment matching “ccc”.");
    expect(finderSummary(0, 6, { ...EMPTY_FINDER, outcome: "in_progress", branch: "main" }, ctx)).toBe("No in-progress deployments from main among the newest 6.");
  });
});

describe("parseFinder / writeFinder", () => {
  it("round-trips through the address and drops defaults and unknowns", () => {
    expect(parseFinder(new URLSearchParams("outcome=nope&find=x"))).toEqual({ ...EMPTY_FINDER, find: "x" });
    const q = new URLSearchParams("tab=deployments&rollout=r1");
    writeFinder(q, { env: "prd", outcome: "failed", branch: "all", find: " ccc " });
    expect(q.toString()).toBe("tab=deployments&rollout=r1&env=prd&outcome=failed&find=ccc");
    writeFinder(q, EMPTY_FINDER);
    expect(q.toString()).toBe("tab=deployments&rollout=r1");
    expect(isFiltered(EMPTY_FINDER)).toBe(false);
  });
});
