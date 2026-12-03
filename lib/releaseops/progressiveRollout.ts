/**
 * Native progressive delivery: canary and blue-green steps driven by V19 with metric checks. Pure.
 *
 * An environment opts in with tags. The deploy workflow moves traffic only when V19 says so: at each
 * step it reports the error counts (and optionally p95 latency) it reads for the new version and for
 * the version already running, and V19 answers wait, advance to the next traffic weight, promote, or
 * roll back. A person can pause, resume, promote early or abort from the cockpit at any time.
 *
 * Tags (all optional except the strategy):
 *   rollout:canary | rollout:blue-green
 *   rollout-steps:5,25,50,100   traffic % for each canary step (blue-green is always one switch to 100)
 *   rollout-wait:5               minutes the new version must hold each step before it can advance (1–120)
 *   rollout-max-error:1          highest error rate (%) the new version may show (0.01–50)
 *   rollout-max-error-delta:0.5  how many points worse than the running version it may be (0–50)
 *   rollout-max-p95:800          highest p95 latency in ms, when reported (1–600000)
 *   rollout-min-requests:100     requests the new version must have served in a step before it is judged
 *
 * Fail closed: with too little traffic or no metrics the rollout waits, and once a step has waited three
 * times its hold time without enough data it rolls back rather than promoting blind.
 */

export type RolloutStrategyKind = "canary" | "blue_green";

export interface RolloutPolicy {
  strategy: RolloutStrategyKind;
  steps: number[];
  waitMinutes: number;
  maxErrorPercent: number;
  maxErrorDeltaPercent: number;
  maxP95Ms: number | null;
  minRequests: number;
}

export const DEFAULT_CANARY_STEPS = [5, 25, 50, 100];
export const MAX_ROLLOUT_STEPS = 10;
/** A step with too little data rolls back after this many hold times. */
export const NO_DATA_GRACE_FACTOR = 3;

const num = (tags: readonly string[], name: string): number | null => {
  const tag = tags.find((t) => t.startsWith(`${name}:`));
  if (!tag) return null;
  const n = Number(tag.slice(name.length + 1));
  return Number.isFinite(n) ? n : NaN;
};

export type RolloutPolicyResult = { ok: true; policy: RolloutPolicy | null } | { ok: false; error: string };

/** The environment's rollout policy from its tags; null when it doesn't use a native rollout. Invalid tags are refused, never guessed. */
export function rolloutPolicyFromTags(tags: readonly string[]): RolloutPolicyResult {
  const kinds = tags.filter((t) => t === "rollout:canary" || t === "rollout:blue-green");
  if (kinds.length === 0) return { ok: true, policy: null };
  if (kinds.length > 1) return { ok: false, error: "Choose one of rollout:canary or rollout:blue-green." };
  const strategy: RolloutStrategyKind = kinds[0] === "rollout:canary" ? "canary" : "blue_green";

  let steps = [100];
  if (strategy === "canary") {
    const tag = tags.find((t) => t.startsWith("rollout-steps:"));
    steps = DEFAULT_CANARY_STEPS;
    if (tag) {
      const parsed = tag.slice("rollout-steps:".length).split(",").map((s) => Number(s.trim()));
      if (parsed.length === 0 || parsed.length > MAX_ROLLOUT_STEPS || parsed.some((n) => !Number.isInteger(n) || n < 1 || n > 100)) return { ok: false, error: "rollout-steps must be up to 10 whole percentages between 1 and 100, such as 5,25,50,100." };
      if (parsed.some((n, i) => i > 0 && n <= parsed[i - 1])) return { ok: false, error: "rollout-steps must increase, such as 5,25,50,100." };
      if (parsed[parsed.length - 1] !== 100) return { ok: false, error: "rollout-steps must end at 100." };
      steps = parsed;
    }
  }
  const range = (name: string, fallback: number | null, min: number, max: number): number | null | string => {
    const v = num(tags, name);
    if (v === null) return fallback;
    if (Number.isNaN(v) || v < min || v > max) return `${name} must be between ${min} and ${max}.`;
    return v;
  };
  const wait = range("rollout-wait", 5, 1, 120);
  const maxError = range("rollout-max-error", 1, 0.01, 50);
  const delta = range("rollout-max-error-delta", 0.5, 0, 50);
  const p95 = range("rollout-max-p95", null, 1, 600_000);
  const minRequests = range("rollout-min-requests", 100, 1, 10_000_000);
  for (const v of [wait, maxError, delta, p95, minRequests]) if (typeof v === "string") return { ok: false, error: v };
  return { ok: true, policy: { strategy, steps, waitMinutes: Math.trunc(wait as number), maxErrorPercent: maxError as number, maxErrorDeltaPercent: delta as number, maxP95Ms: p95 as number | null, minRequests: Math.trunc(minRequests as number) } };
}

export interface RolloutMetrics {
  /** The new version: requests served and how many failed, during the current step. */
  candidate: { requests: number; errors: number; p95Ms?: number | null } | null;
  /** The version already running, over the same period. Optional: without it only absolute limits apply. */
  baseline: { requests: number; errors: number; p95Ms?: number | null } | null;
}

export type ManualControl = "pause" | "resume" | "promote" | "abort";

export interface RolloutState {
  /** Index into policy.steps of the step the traffic is at now. -1 = not started (blue-green: green deployed, no traffic). */
  stepIndex: number;
  stepStartedAt: Date;
  /** The latest manual control a person gave, if any, since the rollout started. */
  manual: ManualControl | null;
}

export type RolloutDecision =
  | { action: "wait"; weight: number; reason: string }
  | { action: "advance"; weight: number; stepIndex: number; reason: string }
  | { action: "promote"; weight: 100; reason: string }
  | { action: "rollback"; weight: 0; reason: string }
  | { action: "paused"; weight: number; reason: string };

const pct = (errors: number, requests: number) => (requests > 0 ? (errors / requests) * 100 : 0);
const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

/** Whether the metrics reported for the current step are within the policy. */
export function judgeMetrics(policy: RolloutPolicy, metrics: RolloutMetrics): { verdict: "pass" | "fail" | "insufficient"; reason: string } {
  const c = metrics.candidate;
  if (!c || !Number.isFinite(c.requests) || !Number.isFinite(c.errors) || c.requests < 0 || c.errors < 0 || c.errors > c.requests) return { verdict: "insufficient", reason: "No usable metrics reported for the new version yet." };
  if (c.requests < policy.minRequests) return { verdict: "insufficient", reason: `The new version has served ${c.requests} of the ${policy.minRequests} requests needed to judge this step.` };
  const rate = pct(c.errors, c.requests);
  if (rate > policy.maxErrorPercent) return { verdict: "fail", reason: `Error rate ${fmt(rate)}% is above the ${fmt(policy.maxErrorPercent)}% limit.` };
  const b = metrics.baseline;
  if (b && Number.isFinite(b.requests) && Number.isFinite(b.errors) && b.requests > 0 && b.errors >= 0 && b.errors <= b.requests) {
    const base = pct(b.errors, b.requests);
    if (rate - base > policy.maxErrorDeltaPercent) return { verdict: "fail", reason: `Error rate ${fmt(rate)}% is ${fmt(rate - base)} points worse than the running version's ${fmt(base)}% (limit ${fmt(policy.maxErrorDeltaPercent)}).` };
  }
  if (policy.maxP95Ms !== null && typeof c.p95Ms === "number" && Number.isFinite(c.p95Ms) && c.p95Ms > policy.maxP95Ms) return { verdict: "fail", reason: `p95 latency ${Math.round(c.p95Ms)} ms is above the ${policy.maxP95Ms} ms limit.` };
  return { verdict: "pass", reason: `Error rate ${fmt(rate)}% over ${c.requests} requests is within limits.` };
}

/** What the workflow should do now. */
export function decideRolloutStep(policy: RolloutPolicy, state: RolloutState, metrics: RolloutMetrics, now: Date): RolloutDecision {
  const weight = state.stepIndex < 0 ? 0 : policy.steps[Math.min(state.stepIndex, policy.steps.length - 1)];
  if (state.manual === "abort") return { action: "rollback", weight: 0, reason: "A person aborted the rollout." };
  if (state.manual === "promote") return { action: "promote", weight: 100, reason: "A person promoted the new version early." };
  // A failing metric rolls back even while paused: pausing holds traffic where it is, never hides a failure.
  const judged = judgeMetrics(policy, metrics);
  if (judged.verdict === "fail" && state.stepIndex >= 0) return { action: "rollback", weight: 0, reason: judged.reason };
  if (judged.verdict === "fail") return { action: "rollback", weight: 0, reason: `${judged.reason} (checked before any traffic moved).` };
  if (state.manual === "pause") return { action: "paused", weight, reason: "A person paused the rollout. Resume or promote it in the cockpit." };

  const elapsedMs = now.getTime() - state.stepStartedAt.getTime();
  const holdMs = policy.waitMinutes * 60_000;
  if (judged.verdict === "insufficient") {
    if (elapsedMs > holdMs * NO_DATA_GRACE_FACTOR) return { action: "rollback", weight: 0, reason: `${judged.reason} Waited ${NO_DATA_GRACE_FACTOR} times the ${policy.waitMinutes}-minute hold, so V19 rolls back rather than promote without evidence.` };
    return { action: "wait", weight, reason: judged.reason };
  }
  // Blue-green before the switch, and every canary step, must hold for the wait time with passing metrics.
  // Blue-green's first check (no traffic yet) uses test traffic against green, so it needs no hold.
  if (state.stepIndex >= 0 && elapsedMs < holdMs) return { action: "wait", weight, reason: `${judged.reason} Holding at ${weight}% for ${Math.ceil((holdMs - elapsedMs) / 60_000)} more ${Math.ceil((holdMs - elapsedMs) / 60_000) === 1 ? "minute" : "minutes"}.` };
  const next = state.stepIndex + 1;
  if (next >= policy.steps.length) return { action: "promote", weight: 100, reason: `${judged.reason} Every step passed.` };
  return { action: "advance", weight: policy.steps[next], stepIndex: next, reason: `${judged.reason} Moving to ${policy.steps[next]}%.` };
}

export interface StoredRolloutEvent { kind: string; action: string; weight: number; stepIndex: number; reason: string; createdAt: Date }

export type RolloutProgress =
  | { phase: "not_started" }
  | { phase: "finished"; decision: RolloutDecision }
  | { phase: "running"; state: RolloutState };

/** The rollout's state from its events, oldest first. The latest step change and the latest manual control win. */
export function rolloutProgressFrom(events: readonly StoredRolloutEvent[]): RolloutProgress {
  const decisions = events.filter((e) => e.kind === "decision");
  if (decisions.length === 0) return { phase: "not_started" };
  const last = decisions[decisions.length - 1];
  if (last.action === "promote" || last.action === "rollback") {
    return { phase: "finished", decision: last.action === "promote" ? { action: "promote", weight: 100, reason: last.reason } : { action: "rollback", weight: 0, reason: last.reason } };
  }
  const advances = decisions.filter((e) => e.action === "advance");
  const step = advances[advances.length - 1];
  return { phase: "running", state: { stepIndex: step ? step.stepIndex : -1, stepStartedAt: (step ?? decisions[0]).createdAt, manual: manualControlFrom(events) } };
}

/** The control a person gave last, if it still applies. A resume clears an earlier pause. */
export function manualControlFrom(events: readonly StoredRolloutEvent[]): ManualControl | null {
  const manual = events.filter((e) => e.kind === "manual").pop();
  return manual && (["pause", "promote", "abort"] as const).includes(manual.action as "pause") ? manual.action as ManualControl : null;
}

export const MANUAL_CONTROLS: readonly ManualControl[] = ["pause", "resume", "promote", "abort"];
export const isManualControl = (v: unknown): v is ManualControl => typeof v === "string" && (MANUAL_CONTROLS as readonly string[]).includes(v);

/** The first answer to a workflow starting a rollout: canary sends the first slice of traffic; blue-green checks green first. */
export function startRollout(policy: RolloutPolicy): RolloutDecision | null {
  if (policy.strategy === "canary") return { action: "advance", weight: policy.steps[0], stepIndex: 0, reason: `Starting the canary at ${policy.steps[0]}%.` };
  return null;
}
