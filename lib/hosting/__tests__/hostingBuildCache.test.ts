import { describe, expect, it } from "vitest";
import { buildDuration, buildHistory, buildSummary, parseBuildStats, previousBuild, type BuildStats } from "@/lib/hosting/hostingBuildCache";
import { parseAgentReport } from "@/lib/hosting/hostingKernel";

const stats = (over: Partial<BuildStats> = {}): BuildStats => ({ seconds: 38, steps: 12, cachedSteps: 9, frameworkCache: "used", fresh: false, ...over });

describe("parseBuildStats", () => {
  it("keeps a well-formed report and rounds numbers", () => {
    expect(parseBuildStats({ seconds: 37.6, steps: 12, cachedSteps: 9, frameworkCache: "used", fresh: false })).toEqual(stats());
    expect(parseBuildStats({ seconds: 5, steps: 0, cachedSteps: 0, frameworkCache: "bogus" })).toEqual({ seconds: 5, steps: 0, cachedSteps: 0, frameworkCache: null, fresh: false });
  });
  it("drops anything malformed or impossible", () => {
    expect(parseBuildStats(null)).toBeNull();
    expect(parseBuildStats({ seconds: -1, steps: 1, cachedSteps: 0 })).toBeNull();
    expect(parseBuildStats({ seconds: 1, steps: 2, cachedSteps: 3 })).toBeNull();
    expect(parseBuildStats({ seconds: "10", steps: 2, cachedSteps: 1 })).toBeNull();
  });
  it("arrives with the agent's report next to the built image", () => {
    const parsed = parseAgentReport({ rollouts: [{ rolloutId: "r1", status: "pulling", builtImageId: `sha256:${"a".repeat(64)}`, buildStats: { seconds: 20, steps: 4, cachedSteps: 4, frameworkCache: null, fresh: false } }, { rolloutId: "r2", status: "pulling", buildStats: { seconds: "x" } }] });
    expect(parsed.ok && parsed.rollouts[0].buildStats).toEqual({ seconds: 20, steps: 4, cachedSteps: 4, frameworkCache: null, fresh: false });
    expect(parsed.ok && "buildStats" in parsed.rollouts[1]).toBe(false);
  });
});

describe("buildSummary", () => {
  it("says what was reused and how it compares with the build before", () => {
    const s = buildSummary(stats(), stats({ seconds: 110, cachedSteps: 2, frameworkCache: "started" }));
    expect(s.headline).toBe("Built in 38 s");
    expect(s.facts).toEqual(["9 of 12 steps reused", "Next.js cache reused", "1 min 12 s faster than the build before"]);
    expect(s.reusedShare).toBe(0.75);
    expect(s.deltaSeconds).toBe(-72);
  });
  it("is honest about first, clean and similar builds", () => {
    expect(buildSummary(stats({ cachedSteps: 0, frameworkCache: "started" }), null).facts).toEqual(["All 12 steps ran", "Next.js cache saved for the next build"]);
    expect(buildSummary(stats({ fresh: true, cachedSteps: 0, frameworkCache: "started" }), null).facts[0]).toBe("Clean build: the cache was cleared, nothing reused");
    expect(buildSummary(stats({ frameworkCache: null }), stats({ seconds: 39 })).facts).toEqual(["9 of 12 steps reused", "About as long as the build before"]);
    expect(buildSummary(stats({ seconds: 90 }), stats()).facts.at(-1)).toBe("52 s slower than the build before");
  });
  it("writes durations plainly", () => {
    expect(buildDuration(8)).toBe("8 s");
    expect(buildDuration(72)).toBe("1 min 12 s");
    expect(buildDuration(600)).toBe("10 min");
  });
});

describe("history", () => {
  const rows = [
    { id: "d", slot: "web-prod", buildStats: stats({ seconds: 30 }) },
    { id: "c", slot: "web-staging", buildStats: stats({ seconds: 50 }) },
    { id: "b", slot: "web-prod", buildStats: null },
    { id: "a", slot: "web-prod", buildStats: stats({ seconds: 120 }) },
  ];
  it("compares with the same environment's build before, skipping builds without stats", () => {
    expect(previousBuild(rows, "d")?.seconds).toBe(120);
    expect(previousBuild(rows, "c")).toBeNull();
    expect(previousBuild(rows, "missing")).toBeNull();
  });
  it("lists the environment's recent builds oldest first", () => {
    expect(buildHistory(rows, "web-prod").map((h) => h.id)).toEqual(["a", "d"]);
    expect(buildHistory(rows, "web-prod", 1).map((h) => h.id)).toEqual(["d"]);
  });
});
