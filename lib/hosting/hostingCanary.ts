/**
 * V19 Hosting gradual rollouts (canary releases), pure: no I/O.
 *
 * A release to an environment with gradual rollout on starts beside the live version and serves a share of the
 * traffic (for example 10%, then 50%), then all of it. Each step lasts a set number of minutes, or until someone
 * moves it on. While it runs, the server's proxy reports requests, 5xx errors and latency for each version every
 * minute; V19 rolls the new version back on its own when it is clearly worse than the live one.
 */

export interface CanaryPolicy { steps: number[]; stepMinutes: number | null; autoRollback: boolean }

export const MAX_CANARY_STEPS = 4;
export const MAX_STEP_MINUTES = 24 * 60;
/** Minutes of comparison kept on a rollout (12 hours). */
export const MAX_CANARY_MINUTES = 720;
/** Below this many canary requests, error rates and latency say too little to act on. */
export const MIN_REQUESTS_TO_JUDGE = 30;
export const MIN_ERRORS_TO_ROLL_BACK = 5;

export type CanaryPolicyError = "canary_steps_invalid" | "canary_minutes_invalid";

/** Settings from the cockpit or API. `steps: []` turns gradual rollout off. */
export function validateCanaryPolicy(raw: Record<string, unknown>): { ok: true; value: { canarySteps: number[]; canaryStepMinutes: number | null; canaryAutoRollback: boolean } } | { ok: false; error: CanaryPolicyError } {
  const steps = raw.steps;
  if (!Array.isArray(steps) || steps.length > MAX_CANARY_STEPS) return { ok: false, error: "canary_steps_invalid" };
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (typeof s !== "number" || !Number.isInteger(s) || s < 1 || s > 99 || (i > 0 && s <= (steps[i - 1] as number))) return { ok: false, error: "canary_steps_invalid" };
  }
  const minutes = raw.stepMinutes ?? null;
  if (minutes !== null && (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_STEP_MINUTES)) return { ok: false, error: "canary_minutes_invalid" };
  const auto = raw.autoRollback === undefined ? true : raw.autoRollback;
  if (typeof auto !== "boolean") return { ok: false, error: "canary_steps_invalid" };
  return { ok: true, value: { canarySteps: steps as number[], canaryStepMinutes: steps.length ? minutes as number | null : null, canaryAutoRollback: auto } };
}

/** "10% → 50% → 100%, 15 minutes each" */
export function describeCanaryPolicy(p: CanaryPolicy): string {
  if (!p.steps.length) return "All traffic at once";
  const ladder = [...p.steps.map((s) => `${s}%`), "100%"].join(" → ");
  const pace = p.stepMinutes === null ? "moved on by hand" : `${p.stepMinutes} minute${p.stepMinutes === 1 ? "" : "s"} each`;
  return `${ladder}, ${pace}${p.autoRollback ? ", automatic rollback" : ""}`;
}

// ---------- the minute-by-minute comparison ----------

export interface VersionMinute { requests: number; errors: number; p95Ms: number | null; probeOk: boolean | null }
export interface CanaryMinute { at: string; percent: number; canary: VersionMinute; stable: VersionMinute }
export interface CanaryStats { minutes: CanaryMinute[] }

const nonNeg = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : 0);
function versionMinute(raw: unknown): VersionMinute {
  const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const requests = nonNeg(x.requests, 10_000_000);
  return { requests, errors: Math.min(nonNeg(x.errors, 10_000_000), requests), p95Ms: typeof x.p95Ms === "number" && Number.isFinite(x.p95Ms) && x.p95Ms >= 0 ? Math.min(Math.round(x.p95Ms), 3_600_000) : null, probeOk: typeof x.probeOk === "boolean" ? x.probeOk : null };
}

/** Stored stats, read defensively. */
export function canaryStatsOf(raw: unknown): CanaryStats {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { minutes?: unknown }).minutes) ? (raw as { minutes: unknown[] }).minutes : [];
  const minutes: CanaryMinute[] = [];
  for (const m of list.slice(-MAX_CANARY_MINUTES)) {
    const x = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
    if (typeof x.at !== "string" || Number.isNaN(Date.parse(x.at))) continue;
    minutes.push({ at: x.at, percent: nonNeg(x.percent, 100), canary: versionMinute(x.canary), stable: versionMinute(x.stable) });
  }
  return { minutes };
}

export function appendCanaryMinute(stats: CanaryStats, minute: CanaryMinute): CanaryStats {
  return { minutes: [...stats.minutes, minute].slice(-MAX_CANARY_MINUTES) };
}

export interface VersionSummary { requests: number; errors: number; errorRate: number | null; p95Ms: number | null }
export interface CanarySummary { canary: VersionSummary; stable: VersionSummary; minutes: number; servedShare: number | null }

function summarizeVersion(list: VersionMinute[]): VersionSummary {
  const requests = list.reduce((a, m) => a + m.requests, 0);
  const errors = list.reduce((a, m) => a + m.errors, 0);
  // Request-weighted average of each minute's p95: close to the real p95 without keeping every request.
  const timed = list.filter((m) => m.p95Ms !== null && m.requests > 0);
  const weight = timed.reduce((a, m) => a + m.requests, 0);
  return { requests, errors, errorRate: requests ? errors / requests : null, p95Ms: weight ? Math.round(timed.reduce((a, m) => a + (m.p95Ms as number) * m.requests, 0) / weight) : null };
}

export function summarizeCanary(stats: CanaryStats): CanarySummary {
  const canary = summarizeVersion(stats.minutes.map((m) => m.canary));
  const stable = summarizeVersion(stats.minutes.map((m) => m.stable));
  const total = canary.requests + stable.requests;
  return { canary, stable, minutes: stats.minutes.length, servedShare: total ? canary.requests / total : null };
}

const pctText = (r: number | null) => (r === null ? "no requests" : `${(r * 100).toFixed(r * 100 >= 10 || r === 0 ? 0 : 1)}%`);

/** Why the new version should be rolled back, or null while it looks no worse than the live one. */
export function canaryProblem(stats: CanaryStats): string | null {
  const last = stats.minutes.slice(-2);
  if (last.length === 2 && last.every((m) => m.canary.probeOk === false)) return "its health check failed 2 minutes in a row";
  const s = summarizeCanary(stats);
  if (s.canary.requests >= MIN_REQUESTS_TO_JUDGE && s.canary.errors >= MIN_ERRORS_TO_ROLL_BACK && s.canary.errorRate !== null) {
    const base = s.stable.errorRate ?? 0;
    if (s.canary.errorRate > Math.max(base * 2, base + 0.01)) return `${pctText(s.canary.errorRate)} of its requests failed with a server error, against ${pctText(s.stable.errorRate)} on the live version`;
  }
  if (s.canary.requests >= MIN_REQUESTS_TO_JUDGE && s.stable.requests >= MIN_REQUESTS_TO_JUDGE && s.canary.p95Ms !== null && s.stable.p95Ms !== null) {
    if (s.canary.p95Ms > s.stable.p95Ms * 1.5 && s.canary.p95Ms - s.stable.p95Ms >= 100) return `it is slower: p95 ${s.canary.p95Ms} ms against ${s.stable.p95Ms} ms on the live version`;
  }
  return null;
}

export interface CanaryRowState {
  steps: number[]; step: number; stepAt: Date | null; stepMinutes: number | null; autoRollback: boolean; stats: CanaryStats;
  /** A V19 Watch metric check of this canary that came out failing (metricVerification.ts), as a reason; null otherwise. */
  metricProblem?: string | null;
}
export type CanaryDecision = { action: "hold" } | { action: "advance"; step: number } | { action: "promote" } | { action: "rollback"; reason: string };

/** What V19 does next with a running canary that passed its health check. */
export function canaryDecision(row: CanaryRowState, now: Date): CanaryDecision {
  if (!row.steps.length) return { action: "promote" };
  if (row.autoRollback) {
    const problem = canaryProblem(row.stats) ?? row.metricProblem ?? null;
    if (problem) return { action: "rollback", reason: problem };
  }
  // Without automatic rollback a failing metric still never moves the canary on: a person decides.
  if (row.metricProblem) return { action: "hold" };
  if (row.stepMinutes === null || !row.stepAt) return { action: "hold" };
  if (now.getTime() - row.stepAt.getTime() < row.stepMinutes * 60_000) return { action: "hold" };
  return row.step + 1 < row.steps.length ? { action: "advance", step: row.step + 1 } : { action: "promote" };
}

/** The share the canary serves now (1-99). */
export function canaryPercent(steps: number[], step: number): number {
  return steps[Math.min(Math.max(step, 0), steps.length - 1)] ?? 100;
}

/** When the current step ends on its own, or null when someone moves it on. */
export function canaryStepEndsAt(row: { stepAt: Date | null; stepMinutes: number | null }): Date | null {
  return row.stepAt && row.stepMinutes !== null ? new Date(row.stepAt.getTime() + row.stepMinutes * 60_000) : null;
}

/**
 * Integer proxy weights so `canaryCount` canary copies together get `percent` of requests and `stableCount`
 * live copies the rest (each copy of a version gets the same weight), reduced to the smallest whole numbers.
 */
export function canaryWeights(percent: number, stableCount: number, canaryCount: number): { stable: number; canary: number } {
  const p = Math.min(Math.max(Math.round(percent), 1), 99);
  let stable = (100 - p) * canaryCount, canary = p * stableCount;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(stable, canary) || 1;
  stable /= g; canary /= g;
  return { stable, canary };
}
