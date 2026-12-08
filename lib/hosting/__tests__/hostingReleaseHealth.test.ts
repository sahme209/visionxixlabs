import { describe, expect, it } from "vitest";
import { compareRelease, coveredSpan, errorRate, releaseWindows, serverErrorShare, span, type HealthRollout, type WindowNumbers } from "../hostingReleaseHealth";

const now = new Date("2026-12-08T12:00:00Z");
const at = (h: number) => new Date(now.getTime() - h * 3_600_000);
const r = (id: string, env: string | null, liveHoursAgo: number, extra: Partial<HealthRollout> = {}): HealthRollout => ({
  id, environmentId: env, commitSha: `${id}000000`, status: "healthy", canaryState: null, startedAt: at(liveHoursAgo + 0.1), finishedAt: at(liveHoursAgo), canaryEndedAt: null, ...extra,
});
const n = (o: Partial<WindowNumbers>): WindowNumbers => ({ liveMs: 3 * 3_600_000, errorLines: 0, errorMs: 3 * 3_600_000, requests: null, status5xx: null, newIssues: 0, ...o });

describe("releaseWindows", () => {
  it("gives each release the time until the next one took over, newest first", () => {
    const w = releaseWindows([r("c", "stg", 1), r("a", "stg", 10), r("b", "stg", 5), r("x", "dev", 2)], now);
    expect(w.map((x) => x.releaseId)).toEqual(["c", "x", "b", "a"]);
    const b = w.find((x) => x.releaseId === "b")!;
    expect(b.from).toEqual(at(5)); expect(b.to).toEqual(at(1)); expect(b.previousId).toBe("a"); expect(b.current).toBe(false);
    const c = w.find((x) => x.releaseId === "c")!;
    expect(c.to).toEqual(now); expect(c.current).toBe(true);
    expect(w.find((x) => x.releaseId === "x")!.previousId).toBeNull();
  });

  it("skips releases that never served alone", () => {
    const w = releaseWindows([
      r("ok", "stg", 10), r("failed", "stg", 8, { status: "failed" }), r("early", "stg", 7, { status: "superseded" }),
      r("rolledback", "stg", 6, { canaryState: "rolled_back" }), r("rolling", "stg", 1, { canaryState: "running" }), r("noenv", null, 3),
    ], now);
    expect(w.map((x) => x.releaseId)).toEqual(["ok"]);
    expect(w[0]!.current).toBe(true);
  });

  it("starts a promoted gradual rollout when it was promoted", () => {
    const w = releaseWindows([r("old", "stg", 10), r("new", "stg", 4, { canaryState: "promoted", canaryEndedAt: at(3) })], now);
    expect(w[0]!.from).toEqual(at(3));
    expect(w[1]!.to).toEqual(at(3));
  });
});

describe("coveredSpan", () => {
  it("clips to what is still kept", () => {
    expect(coveredSpan({ from: at(100), to: at(1) }, now, 72 * 3_600_000)).toEqual({ from: at(72), to: at(1) });
    expect(coveredSpan({ from: at(100), to: at(80) }, now, 72 * 3_600_000)).toBeNull();
  });
});

describe("rates", () => {
  it("needs 15 minutes of logs and 50 requests", () => {
    expect(errorRate(n({ errorLines: 30, errorMs: 3_600_000 }))).toBe(30);
    expect(errorRate(n({ errorLines: 30, errorMs: 10 * 60_000 }))).toBeNull();
    expect(serverErrorShare(n({ requests: 200, status5xx: 10 }))).toBe(0.05);
    expect(serverErrorShare(n({ requests: 40, status5xx: 10 }))).toBeNull();
    expect(serverErrorShare(n({}))).toBeNull();
  });
});

describe("compareRelease", () => {
  it("flags clearly more errors with how many times", () => {
    const h = compareRelease(n({ errorLines: 120, newIssues: 2 }), n({ errorLines: 12 }), "aaaaaaa1", "Staging");
    expect(h.verdict).toBe("worse");
    expect(h.pill).toBe("2 new errors · errors up 10×");
    expect(h.sentence).toContain("40 error lines an hour over 3 hours live, against 4 error lines an hour for release aaaaaaa before it.");
    expect(h.sentence).toContain("2 kinds of error first appeared in this release.");
  });

  it("counts errors appearing where there were none as worse", () => {
    expect(compareRelease(n({ errorLines: 30 }), n({ errorLines: 0 }), "b", "Staging").pill).toBe("errors up");
  });

  it("ignores small differences", () => {
    const h = compareRelease(n({ errorLines: 9 }), n({ errorLines: 3 }), "b", "Staging");
    expect(h.verdict).toBe("similar"); expect(h.pill).toBeNull();
  });

  it("flags a clearly higher 5xx share", () => {
    const h = compareRelease(n({ requests: 1000, status5xx: 30 }), n({ requests: 1000, status5xx: 2 }), "b", "Staging");
    expect(h.verdict).toBe("worse"); expect(h.pill).toBe("5xx up 15×");
    expect(h.sentence).toContain("3% of requests answered 5xx");
  });

  it("says better when clearly fewer", () => {
    expect(compareRelease(n({ errorLines: 0 }), n({ errorLines: 90 }), "b", "Staging").verdict).toBe("better");
  });

  it("is too soon before 15 minutes, keeping new errors visible", () => {
    const h = compareRelease(n({ liveMs: 5 * 60_000, errorMs: 5 * 60_000, newIssues: 1 }), n({}), "b", "Staging");
    expect(h.verdict).toBe("too_soon"); expect(h.pill).toBe("1 new error");
    expect(h.sentence).toContain("Live for 5 minutes");
  });

  it("never treats gone logs as zero", () => {
    const h = compareRelease(n({ liveMs: 9 * 86_400_000, errorMs: 0 }), n({}), "b", "Staging");
    expect(h.verdict).toBe("not_known"); expect(h.errorRate).toBeNull();
  });

  it("has nothing to compare for the first release", () => {
    const h = compareRelease(n({ errorLines: 6 }), null, null, "Staging");
    expect(h.verdict).toBe("first"); expect(h.sentence).toContain("first release V19 has numbers for in Staging");
    const g = compareRelease(n({ errorLines: 6 }), n({ errorMs: 0 }), "ccccccc9", "Staging");
    expect(g.verdict).toBe("first"); expect(g.sentence).toContain("release ccccccc before it has no numbers left");
  });
});

describe("span", () => {
  it("reads naturally", () => {
    expect(span(60_000)).toBe("1 minute"); expect(span(90 * 60_000)).toBe("2 hours"); expect(span(3 * 86_400_000)).toBe("3 days");
  });
});

describe("worse release alert", () => {
  it("is due once the release has served alone for 30 to 60 minutes", async () => {
    const { releaseCheckDue } = await import("../hostingReleaseHealth");
    const w = (mins: number, current = true, previousId: string | null = "p") => ({ from: new Date(now.getTime() - mins * 60_000), current, previousId });
    expect(releaseCheckDue(w(29), now)).toBe(false);
    expect(releaseCheckDue(w(30), now)).toBe(true);
    expect(releaseCheckDue(w(59), now)).toBe(true);
    expect(releaseCheckDue(w(60), now)).toBe(false);
    expect(releaseCheckDue(w(40, false), now)).toBe(false);
    expect(releaseCheckDue(w(40, true, null), now)).toBe(false);
  });

  it("names the release and how to go back", async () => {
    const { worseReleaseSummary } = await import("../hostingReleaseHealth");
    const h = compareRelease(n({ errorLines: 120, liveMs: 30 * 60_000, errorMs: 30 * 60_000 }), n({ errorLines: 6 }), "aaaaaaa1", "Staging");
    const s = worseReleaseSummary("e93b2f17c0", h);
    expect(s).toMatch(/^Release e93b2f1 looks worse than the one before it\. 240 error lines an hour over 30 minutes live/);
    expect(s).toMatch(/roll back from Deployments\.$/);
  });
});
