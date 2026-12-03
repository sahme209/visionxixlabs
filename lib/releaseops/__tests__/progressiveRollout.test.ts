import { describe, expect, it } from "vitest";
import { decideRolloutStep, judgeMetrics, rolloutPolicyFromTags, type RolloutPolicy } from "@/lib/releaseops/progressiveRollout";

const policy = (tags: string[]): RolloutPolicy => { const r = rolloutPolicyFromTags(tags); if (!r.ok || !r.policy) throw new Error("no policy"); return r.policy; };
const t0 = new Date("2026-12-03T12:00:00Z");
const later = (min: number) => new Date(t0.getTime() + min * 60_000);
const good = { candidate: { requests: 1000, errors: 2 }, baseline: { requests: 9000, errors: 18 } };

describe("rollout policy from environment tags", () => {
  it("is off without a strategy tag and uses safe defaults with one", () => {
    expect(rolloutPolicyFromTags(["tier:prod"])).toEqual({ ok: true, policy: null });
    expect(policy(["rollout:canary"])).toEqual({ strategy: "canary", steps: [5, 25, 50, 100], waitMinutes: 5, maxErrorPercent: 1, maxErrorDeltaPercent: 0.5, maxP95Ms: null, minRequests: 100 });
    expect(policy(["rollout:blue-green", "rollout-steps:10,100"]).steps).toEqual([100]);
    expect(policy(["rollout:canary", "rollout-steps:10,50,100", "rollout-wait:2", "rollout-max-p95:800"])).toMatchObject({ steps: [10, 50, 100], waitMinutes: 2, maxP95Ms: 800 });
  });

  it("refuses tags it can't apply exactly", () => {
    for (const bad of [["rollout:canary", "rollout:blue-green"], ["rollout:canary", "rollout-steps:50,25,100"], ["rollout:canary", "rollout-steps:5,50"], ["rollout:canary", "rollout-steps:0,100"], ["rollout:canary", "rollout-wait:0"], ["rollout:canary", "rollout-max-error:abc"], ["rollout:canary", "rollout-max-error:90"]]) {
      expect(rolloutPolicyFromTags(bad).ok).toBe(false);
    }
  });
});

describe("metric checks", () => {
  const p = policy(["rollout:canary", "rollout-max-p95:800"]);
  it("passes within limits and fails on absolute rate, worse-than-running and latency", () => {
    expect(judgeMetrics(p, good).verdict).toBe("pass");
    expect(judgeMetrics(p, { candidate: { requests: 1000, errors: 20 }, baseline: null })).toMatchObject({ verdict: "fail", reason: expect.stringContaining("2% is above the 1% limit") });
    expect(judgeMetrics(p, { candidate: { requests: 1000, errors: 9 }, baseline: { requests: 1000, errors: 1 } })).toMatchObject({ verdict: "fail", reason: expect.stringContaining("worse than the running version") });
    expect(judgeMetrics(p, { candidate: { requests: 1000, errors: 0, p95Ms: 1200 }, baseline: null })).toMatchObject({ verdict: "fail", reason: expect.stringContaining("p95 latency 1200 ms") });
  });
  it("never judges on too little or impossible data", () => {
    expect(judgeMetrics(p, { candidate: { requests: 40, errors: 0 }, baseline: null }).verdict).toBe("insufficient");
    expect(judgeMetrics(p, { candidate: null, baseline: null }).verdict).toBe("insufficient");
    expect(judgeMetrics(p, { candidate: { requests: 100, errors: 200 }, baseline: null }).verdict).toBe("insufficient");
  });
});

describe("rollout decisions", () => {
  const p = policy(["rollout:canary", "rollout-steps:10,50,100", "rollout-wait:5"]);
  it("holds each step for the wait time, then advances, then promotes", () => {
    expect(decideRolloutStep(p, { stepIndex: 0, stepStartedAt: t0, manual: null }, good, later(2))).toMatchObject({ action: "wait", weight: 10 });
    expect(decideRolloutStep(p, { stepIndex: 0, stepStartedAt: t0, manual: null }, good, later(6))).toMatchObject({ action: "advance", weight: 50, stepIndex: 1 });
    expect(decideRolloutStep(p, { stepIndex: 2, stepStartedAt: t0, manual: null }, good, later(6))).toMatchObject({ action: "promote", weight: 100 });
  });
  it("rolls back as soon as a metric fails, even while paused", () => {
    const bad = { candidate: { requests: 500, errors: 50 }, baseline: null };
    expect(decideRolloutStep(p, { stepIndex: 1, stepStartedAt: t0, manual: null }, bad, later(1))).toMatchObject({ action: "rollback", weight: 0 });
    expect(decideRolloutStep(p, { stepIndex: 1, stepStartedAt: t0, manual: "pause" }, bad, later(1))).toMatchObject({ action: "rollback" });
  });
  it("waits on too little data, then rolls back instead of promoting blind", () => {
    const thin = { candidate: { requests: 3, errors: 0 }, baseline: null };
    expect(decideRolloutStep(p, { stepIndex: 0, stepStartedAt: t0, manual: null }, thin, later(14))).toMatchObject({ action: "wait" });
    expect(decideRolloutStep(p, { stepIndex: 0, stepStartedAt: t0, manual: null }, thin, later(16))).toMatchObject({ action: "rollback", reason: expect.stringContaining("rather than promote without evidence") });
  });
  it("follows a person's pause, early promotion and abort", () => {
    expect(decideRolloutStep(p, { stepIndex: 1, stepStartedAt: t0, manual: "pause" }, good, later(30))).toMatchObject({ action: "paused", weight: 50 });
    expect(decideRolloutStep(p, { stepIndex: 1, stepStartedAt: t0, manual: "resume" }, good, later(30))).toMatchObject({ action: "advance", weight: 100 });
    expect(decideRolloutStep(p, { stepIndex: 0, stepStartedAt: t0, manual: "promote" }, { candidate: null, baseline: null }, later(0))).toMatchObject({ action: "promote" });
    expect(decideRolloutStep(p, { stepIndex: 0, stepStartedAt: t0, manual: "abort" }, good, later(0))).toMatchObject({ action: "rollback", reason: "A person aborted the rollout." });
  });
  it("blue-green checks green before any traffic moves, then switches once and holds", () => {
    const bg = policy(["rollout:blue-green", "rollout-wait:10"]);
    expect(decideRolloutStep(bg, { stepIndex: -1, stepStartedAt: t0, manual: null }, good, later(0))).toMatchObject({ action: "advance", weight: 100, stepIndex: 0 });
    expect(decideRolloutStep(bg, { stepIndex: -1, stepStartedAt: t0, manual: null }, { candidate: { requests: 200, errors: 50 }, baseline: null }, later(0))).toMatchObject({ action: "rollback", reason: expect.stringContaining("before any traffic moved") });
    expect(decideRolloutStep(bg, { stepIndex: 0, stepStartedAt: t0, manual: null }, good, later(5))).toMatchObject({ action: "wait", weight: 100 });
    expect(decideRolloutStep(bg, { stepIndex: 0, stepStartedAt: t0, manual: null }, good, later(11))).toMatchObject({ action: "promote" });
  });
});

import { rolloutProgressFrom, startRollout } from "@/lib/releaseops/progressiveRollout";

describe("rollout progress from stored events", () => {
  const e = (kind: string, action: string, stepIndex: number, min: number, weight = 0) => ({ kind, action, weight, stepIndex, reason: action, createdAt: later(min) });
  it("starts, tracks the latest step and its start time, and the latest manual control", () => {
    expect(rolloutProgressFrom([])).toEqual({ phase: "not_started" });
    const events = [e("decision", "advance", 0, 0, 5), e("decision", "wait", 0, 2, 5), e("decision", "advance", 1, 6, 25), e("manual", "pause", 0, 7), e("decision", "paused", 1, 8, 25)];
    expect(rolloutProgressFrom(events)).toEqual({ phase: "running", state: { stepIndex: 1, stepStartedAt: later(6), manual: "pause" } });
    expect(rolloutProgressFrom([...events, e("manual", "resume", 0, 9)])).toMatchObject({ phase: "running", state: { manual: null } });
  });
  it("blue-green waits at no traffic until green passes", () => {
    expect(rolloutProgressFrom([e("decision", "wait", -1, 0)])).toEqual({ phase: "running", state: { stepIndex: -1, stepStartedAt: later(0), manual: null } });
  });
  it("is finished after a promotion or rollback, and stays finished", () => {
    expect(rolloutProgressFrom([e("decision", "advance", 0, 0), e("decision", "rollback", 0, 3)])).toMatchObject({ phase: "finished", decision: { action: "rollback", weight: 0 } });
    expect(rolloutProgressFrom([e("decision", "advance", 0, 0), e("decision", "promote", 0, 3), e("manual", "abort", 0, 4)])).toMatchObject({ phase: "finished", decision: { action: "promote" } });
  });
  it("starts a canary at its first step; blue-green has no traffic to start", () => {
    expect(startRollout(policy(["rollout:canary", "rollout-steps:10,100"]))).toMatchObject({ action: "advance", weight: 10, stepIndex: 0 });
    expect(startRollout(policy(["rollout:blue-green"]))).toBeNull();
  });
});
