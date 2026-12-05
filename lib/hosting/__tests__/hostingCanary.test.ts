import { describe, expect, it } from "vitest";
import { appendCanaryMinute, canaryDecision, canaryPercent, canaryProblem, canaryStatsOf, canaryStepEndsAt, canaryWeights, describeCanaryPolicy, summarizeCanary, validateCanaryPolicy, type CanaryMinute, type CanaryStats } from "../hostingCanary";
import { desiredState, type RolloutRow } from "../hostingKernel";
import { parseTraffic } from "../hostingOps";

const v = (requests: number, errors = 0, p95Ms: number | null = 100, probeOk: boolean | null = true) => ({ requests, errors, p95Ms, probeOk });
const minute = (i: number, canary: CanaryMinute["canary"], stable: CanaryMinute["stable"]): CanaryMinute => ({ at: new Date(Date.UTC(2026, 11, 5, 12, i)).toISOString(), percent: 10, canary, stable });
const stats = (...minutes: CanaryMinute[]): CanaryStats => ({ minutes });

describe("gradual rollout settings", () => {
  it("accepts up to 4 rising shares, minutes or by hand, and defaults to automatic rollback", () => {
    expect(validateCanaryPolicy({ steps: [10, 50], stepMinutes: 15 })).toEqual({ ok: true, value: { canarySteps: [10, 50], canaryStepMinutes: 15, canaryAutoRollback: true } });
    expect(validateCanaryPolicy({ steps: [5, 25, 50, 75], stepMinutes: null, autoRollback: false })).toEqual({ ok: true, value: { canarySteps: [5, 25, 50, 75], canaryStepMinutes: null, canaryAutoRollback: false } });
    // Off clears the pace.
    expect(validateCanaryPolicy({ steps: [], stepMinutes: 30 })).toEqual({ ok: true, value: { canarySteps: [], canaryStepMinutes: null, canaryAutoRollback: true } });
  });

  it("refuses steps that don't rise, leave 1–99, are too many or aren't whole, and bad minutes", () => {
    for (const steps of [[50, 10], [10, 10], [0], [100], [10, 20, 30, 40, 50], [12.5], ["10"], "10"]) expect(validateCanaryPolicy({ steps, stepMinutes: 10 })).toEqual({ ok: false, error: "canary_steps_invalid" });
    for (const stepMinutes of [0, 1441, 2.5, "15"]) expect(validateCanaryPolicy({ steps: [10], stepMinutes })).toEqual({ ok: false, error: "canary_minutes_invalid" });
    expect(validateCanaryPolicy({ steps: [10], autoRollback: "yes" })).toEqual({ ok: false, error: "canary_steps_invalid" });
  });

  it("describes the setting in words", () => {
    expect(describeCanaryPolicy({ steps: [], stepMinutes: null, autoRollback: true })).toBe("All traffic at once");
    expect(describeCanaryPolicy({ steps: [10, 50], stepMinutes: 15, autoRollback: true })).toBe("10% → 50% → 100%, 15 minutes each, automatic rollback");
    expect(describeCanaryPolicy({ steps: [20], stepMinutes: null, autoRollback: false })).toBe("20% → 100%, moved on by hand");
    expect(describeCanaryPolicy({ steps: [20], stepMinutes: 1, autoRollback: false })).toBe("20% → 100%, 1 minute each");
  });
});

describe("the minute-by-minute comparison", () => {
  it("reads stored stats defensively and keeps at most 12 hours", () => {
    expect(canaryStatsOf(null)).toEqual({ minutes: [] });
    const read = canaryStatsOf({ minutes: [{ at: "nope" }, { at: "2026-12-05T12:00:00Z", percent: 500, canary: { requests: -3, errors: 9, p95Ms: "x" }, stable: { requests: 10, errors: 20, probeOk: false } }] });
    expect(read.minutes).toEqual([{ at: "2026-12-05T12:00:00Z", percent: 100, canary: { requests: 0, errors: 0, p95Ms: null, probeOk: null }, stable: { requests: 10, errors: 10, p95Ms: null, probeOk: false } }]);
    let s: CanaryStats = { minutes: [] };
    for (let i = 0; i < 730; i++) s = appendCanaryMinute(s, minute(i, v(1), v(1)));
    expect(s.minutes).toHaveLength(720);
  });

  it("summarizes requests, error rates, a request-weighted p95 and the share served", () => {
    const s = summarizeCanary(stats(minute(0, v(10, 1, 200), v(90, 0, 100)), minute(1, v(30, 0, 100), v(70, 1, null))));
    expect(s.canary).toEqual({ requests: 40, errors: 1, errorRate: 1 / 40, p95Ms: 125 });
    expect(s.stable).toEqual({ requests: 160, errors: 1, errorRate: 1 / 160, p95Ms: 100 });
    expect(s.servedShare).toBe(0.2);
    expect(summarizeCanary(stats()).servedShare).toBeNull();
  });

  it("rolls back on a failing health check, clearly more errors, or a clearly slower p95; holds otherwise", () => {
    expect(canaryProblem(stats(minute(0, v(5, 0, 100, false), v(50)), minute(1, v(5, 0, 100, false), v(50))))).toMatch(/health check failed 2 minutes/);
    expect(canaryProblem(stats(minute(0, v(5, 0, 100, false), v(50)), minute(1, v(5, 0, 100, true), v(50))))).toBeNull();
    // 6 errors in 40 (15%) against 1% on the live version.
    expect(canaryProblem(stats(minute(0, v(40, 6), v(400, 4))))).toBe("15% of its requests failed with a server error, against 1.0% on the live version");
    // Too few requests or errors to judge.
    expect(canaryProblem(stats(minute(0, v(20, 6), v(400))))).toBeNull();
    expect(canaryProblem(stats(minute(0, v(400, 4), v(400))))).toBeNull();
    // Within twice the live rate plus a point: no rollback for noise.
    expect(canaryProblem(stats(minute(0, v(1000, 15), v(1000, 10))))).toBeNull();
    expect(canaryProblem(stats(minute(0, v(40, 0, 400), v(400, 0, 200))))).toBe("it is slower: p95 400 ms against 200 ms on the live version");
    // 1.5× slower but less than 100 ms more.
    expect(canaryProblem(stats(minute(0, v(40, 0, 60), v(400, 0, 30))))).toBeNull();
  });

  it("advances when a step's time is up, promotes after the last, and holds while moved on by hand", () => {
    const at = new Date(Date.UTC(2026, 11, 5, 12, 0));
    const base = { steps: [10, 50], step: 0, stepAt: at, stepMinutes: 15, autoRollback: true, stats: stats() };
    expect(canaryDecision(base, new Date(at.getTime() + 14 * 60_000))).toEqual({ action: "hold" });
    expect(canaryDecision(base, new Date(at.getTime() + 15 * 60_000))).toEqual({ action: "advance", step: 1 });
    expect(canaryDecision({ ...base, step: 1 }, new Date(at.getTime() + 15 * 60_000))).toEqual({ action: "promote" });
    expect(canaryDecision({ ...base, stepMinutes: null }, new Date(at.getTime() + 999 * 60_000))).toEqual({ action: "hold" });
    expect(canaryDecision({ ...base, stepAt: null }, new Date())).toEqual({ action: "hold" });
    const bad = stats(minute(0, v(40, 6), v(400, 0)));
    expect(canaryDecision({ ...base, stats: bad }, at)).toMatchObject({ action: "rollback" });
    expect(canaryDecision({ ...base, stats: bad, autoRollback: false }, at)).toEqual({ action: "hold" });
    expect(canaryDecision({ ...base, steps: [] }, at)).toEqual({ action: "promote" });
    expect(canaryStepEndsAt({ stepAt: at, stepMinutes: 15 })?.toISOString()).toBe("2026-12-05T12:15:00.000Z");
    expect(canaryStepEndsAt({ stepAt: at, stepMinutes: null })).toBeNull();
    expect(canaryPercent([10, 50], 1)).toBe(50);
    expect(canaryPercent([10, 50], 9)).toBe(50);
    expect(canaryPercent([], 0)).toBe(100);
  });

  it("splits proxy weights so the canary copies together get its share", () => {
    expect(canaryWeights(20, 3, 3)).toEqual({ stable: 4, canary: 1 });
    expect(canaryWeights(60, 3, 3)).toEqual({ stable: 2, canary: 3 });
    // 10% with 2 live copies and 1 canary copy: each live copy 9, the canary 2 → 2 / 20 = 10%.
    expect(canaryWeights(10, 2, 1)).toEqual({ stable: 9, canary: 2 });
    expect(canaryWeights(0, 1, 1)).toEqual({ stable: 99, canary: 1 });
  });
});

const row = (id: string, status: string, minute: number, canaryState: string | null = null): RolloutRow => ({ id, slot: "web", image: `ghcr.io/a/b@sha256:${"a".repeat(64)}`, commitSha: "c".repeat(40), port: 3000, healthPath: "/", domains: [], config: [], status, createdAt: new Date(Date.UTC(2026, 11, 5, 12, minute)), canaryState });

describe("desired state with gradual rollouts", () => {
  it("runs a healthy canary beside the live version", () => {
    const [s] = desiredState([row("live", "healthy", 1), row("new", "healthy", 2, "running")]);
    expect([s.current?.id, s.canary?.id, s.next, s.retiredCanaries, s.orphanCanary]).toEqual(["live", "new", null, [], null]);
  });

  it("a promoted canary is simply current; a rolled-back one is not", () => {
    expect(desiredState([row("live", "healthy", 1), row("new", "healthy", 2, "promoted")])[0]).toMatchObject({ current: { id: "new" }, canary: null });
    expect(desiredState([row("live", "healthy", 1), row("new", "superseded", 2, "rolled_back")])[0]).toMatchObject({ current: { id: "live" }, canary: null });
  });

  it("a newer deploy retires the running canary while it rolls out", () => {
    const [s] = desiredState([row("live", "healthy", 1), row("canary", "healthy", 2, "running"), row("newer", "pending", 3)]);
    expect([s.current?.id, s.canary, s.next?.id, s.retiredCanaries]).toEqual(["live", null, "newer", ["canary"]]);
  });

  it("a canary with no live version beside it serves everything", () => {
    const [s] = desiredState([row("only", "healthy", 2, "running")]);
    expect([s.current?.id, s.canary, s.orphanCanary, s.retiredCanaries]).toEqual(["only", null, "only", []]);
  });

  it("an older still-running canary behind the live version is retired", () => {
    const [s] = desiredState([row("old-canary", "healthy", 1, "running"), row("live", "healthy", 2)]);
    expect([s.current?.id, s.canary, s.retiredCanaries]).toEqual(["live", null, ["old-canary"]]);
  });
});

describe("traffic by version", () => {
  it("keeps the per-version split only when both versions are reported", () => {
    const versions = [{ rolloutId: "a", role: "stable", requests: 80, errors: 1, p95Ms: 90, probeOk: true }, { rolloutId: "b", role: "canary", requests: 20, errors: 30, p95Ms: 120, probeOk: false }];
    const [t] = parseTraffic([{ slot: "web-prod", requests: 100, versions }]);
    expect(t.versions).toEqual([{ rolloutId: "a", role: "stable", requests: 80, errors: 1, p95Ms: 90, probeOk: true }, { rolloutId: "b", role: "canary", requests: 20, errors: 20, p95Ms: 120, probeOk: false }]);
    expect(parseTraffic([{ slot: "web-prod", versions: [versions[0]] }])[0].versions).toBeUndefined();
    expect(parseTraffic([{ slot: "web-prod", versions: [{ ...versions[0], role: "boss" }, versions[1]] }])[0].versions).toBeUndefined();
    expect(parseTraffic([{ slot: "web-prod", versions: [{ ...versions[0], rolloutId: "../x" }, versions[1]] }])[0].versions).toBeUndefined();
  });
});
