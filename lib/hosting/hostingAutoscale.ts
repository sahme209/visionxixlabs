/**
 * V19 Hosting autoscaling: an environment runs between `min` and `max` copies and V19 adds or removes copies
 * from what the server measures, like Render's autoscaling (CPU and memory targets) and Heroku's (response time).
 * Pure rules, safe in the browser; saved by hostingOpsStore.ts, applied by hostingAutoscaleStore.ts when the
 * server checks in. The server's agent already reports each environment's CPU and memory every minute and its
 * traffic per minute, so no agent change is needed: V19 changes the number of copies and the agent follows,
 * starting new copies health-checked before taking traffic.
 *
 * - Signals (any of them, at least one): CPU per copy (% of its CPU limit, or of one core without a limit),
 *   memory per copy (% of its memory limit, so a limit is required), p95 response time, requests per copy a minute.
 * - Up: when a signal is over its target in each of the last 3 minutes, to the copies that bring the busiest signal
 *   back to its target (at least one more), at most `max`. Not again within 3 minutes.
 * - Down: one copy at a time, when every signal stayed under 60% of its target for the last 10 minutes, at least
 *   `min`. Not within 10 minutes of the last change. Minutes without numbers never count as quiet.
 * - Never while a deploy or a gradual rollout of that environment is under way, and never with a persistent disk
 *   (a disk belongs to one copy). A background worker can scale on CPU and memory only (it has no traffic).
 */

export const MAX_COPIES = 10;
export const UP_MINUTES = 3;
export const DOWN_MINUTES = 10;
export const UP_COOLDOWN_MS = 3 * 60_000;
export const DOWN_COOLDOWN_MS = 10 * 60_000;
export const QUIET_SHARE = 0.6;

export interface Autoscale { min: number; max: number; cpuPercent: number | null; memoryPercent: number | null; p95Ms: number | null; requestsPerCopy: number | null }

export type AutoscaleError = "autoscale_invalid" | "autoscale_range_invalid" | "autoscale_needs_signal" | "autoscale_cpu_invalid" | "autoscale_memory_invalid" | "autoscale_memory_needs_limit" | "autoscale_p95_invalid" | "autoscale_requests_invalid" | "autoscale_worker_no_traffic" | "autoscale_disk";

const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);
const opt = (v: unknown): number | null | "bad" => (v === null || v === undefined || v === "" ? null : int(v) ?? "bad");

/** What was saved, or null when autoscaling is off. */
export function autoscaleOf(raw: unknown): Autoscale | null {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return null;
  const checked = validateAutoscale({ on: true, ...o }, { memoryLimitMb: 1, worker: false, disk: false });
  return checked.ok ? checked.value : null;
}

/** A form's input. `{ on: false }` switches autoscaling off (the copies stay as they are). */
export function validateAutoscale(raw: unknown, ctx: { memoryLimitMb: number | null; worker: boolean; disk: boolean }): { ok: true; value: Autoscale | null } | { ok: false; error: AutoscaleError } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return { ok: false, error: "autoscale_invalid" };
  if (o.on === false) return { ok: true, value: null };
  if (ctx.disk) return { ok: false, error: "autoscale_disk" };
  const min = int(o.min), max = int(o.max);
  if (min === null || max === null || min < 1 || max > MAX_COPIES || min >= max) return { ok: false, error: "autoscale_range_invalid" };
  const cpu = opt(o.cpuPercent), memory = opt(o.memoryPercent), p95 = opt(o.p95Ms), requests = opt(o.requestsPerCopy);
  if (cpu === "bad" || (cpu !== null && (cpu < 10 || cpu > 95))) return { ok: false, error: "autoscale_cpu_invalid" };
  if (memory === "bad" || (memory !== null && (memory < 10 || memory > 95))) return { ok: false, error: "autoscale_memory_invalid" };
  if (memory !== null && !ctx.memoryLimitMb) return { ok: false, error: "autoscale_memory_needs_limit" };
  if (p95 === "bad" || (p95 !== null && (p95 < 50 || p95 > 10_000))) return { ok: false, error: "autoscale_p95_invalid" };
  if (requests === "bad" || (requests !== null && (requests < 1 || requests > 100_000))) return { ok: false, error: "autoscale_requests_invalid" };
  if (ctx.worker && (p95 !== null || requests !== null)) return { ok: false, error: "autoscale_worker_no_traffic" };
  if (cpu === null && memory === null && p95 === null && requests === null) return { ok: false, error: "autoscale_needs_signal" };
  return { ok: true, value: { min, max, cpuPercent: cpu, memoryPercent: memory, p95Ms: p95, requestsPerCopy: requests } };
}

export function describeAutoscale(a: Autoscale | null): string {
  if (!a) return "a fixed number of copies";
  const signals = [
    a.cpuPercent !== null ? `CPU ${a.cpuPercent}%` : null,
    a.memoryPercent !== null ? `memory ${a.memoryPercent}%` : null,
    a.p95Ms !== null ? `p95 ${a.p95Ms} ms` : null,
    a.requestsPerCopy !== null ? `${a.requestsPerCopy} requests a minute per copy` : null,
  ].filter(Boolean);
  return `${a.min} to ${a.max} copies, aiming at ${signals.join(", ")}`;
}

/** One minute of an environment: CPU (% of one core) and memory summed over its copies, and its traffic. */
export interface AutoscaleMinute { cpuPercent: number | null; memoryMb: number | null; requests: number | null; p95Ms: number | null }

export interface AutoscaleInput {
  setting: Autoscale; copies: number; cpuLimit: number | null; memoryLimitMb: number | null;
  /** Oldest first, one per minute, the newest last. */
  minutes: AutoscaleMinute[];
  lastScaledAt: Date | null; now: Date; busy: boolean;
}

/** Each signal's load as a share of its target for one minute (1 = at target), or null without a number. */
function loads(s: Autoscale, m: AutoscaleMinute, copies: number, cpuLimit: number | null, memoryLimitMb: number | null): Array<{ name: string; ratio: number | null }> {
  const per = (v: number | null) => (v === null ? null : v / Math.max(1, copies));
  const out: Array<{ name: string; ratio: number | null }> = [];
  if (s.cpuPercent !== null) { const c = per(m.cpuPercent); out.push({ name: "CPU", ratio: c === null ? null : (c / (cpuLimit ?? 1)) / s.cpuPercent }); }
  if (s.memoryPercent !== null) { const mb = per(m.memoryMb); out.push({ name: "memory", ratio: mb === null || !memoryLimitMb ? null : ((mb / memoryLimitMb) * 100) / s.memoryPercent }); }
  if (s.p95Ms !== null) out.push({ name: "p95 response time", ratio: m.p95Ms === null ? null : m.p95Ms / s.p95Ms });
  if (s.requestsPerCopy !== null) { const r = per(m.requests); out.push({ name: "requests per copy", ratio: r === null ? null : r / s.requestsPerCopy }); }
  return out;
}

/** The number of copies to run now and why, or null to leave it. */
export function autoscaleDecision(i: AutoscaleInput): { instances: number; reason: string } | null {
  const { setting: s, copies } = i;
  if (copies < s.min) return { instances: s.min, reason: `below the minimum of ${s.min}` };
  if (copies > s.max) return { instances: s.max, reason: `above the maximum of ${s.max}` };
  if (i.busy) return null;
  const since = i.lastScaledAt ? i.now.getTime() - i.lastScaledAt.getTime() : Infinity;
  const recent = i.minutes.slice(-UP_MINUTES);
  if (copies < s.max && since >= UP_COOLDOWN_MS && recent.length === UP_MINUTES) {
    const perMinute = recent.map((m) => loads(s, m, copies, i.cpuLimit, i.memoryLimitMb));
    const names = perMinute[0].map((l) => l.name);
    const over = names.filter((_, k) => perMinute.every((ls) => (ls[k].ratio ?? 0) > 1));
    if (over.length) {
      const worst = Math.max(...over.map((n) => { const k = names.indexOf(n); return Math.max(...perMinute.map((ls) => ls[k].ratio ?? 0)); }));
      const want = Math.min(s.max, Math.max(copies + 1, Math.ceil(copies * worst)));
      return { instances: want, reason: `${over.join(" and ")} over target for ${UP_MINUTES} minutes` };
    }
  }
  const window = i.minutes.slice(-DOWN_MINUTES);
  if (copies > s.min && since >= DOWN_COOLDOWN_MS && window.length === DOWN_MINUTES) {
    // After removing one copy the others carry its share, so judge the load as it would be with one fewer.
    const fewer = copies - 1;
    const quiet = window.every((m) => loads(s, m, copies, i.cpuLimit, i.memoryLimitMb).every((l) => l.ratio !== null && (l.name === "p95 response time" ? l.ratio : (l.ratio * copies) / fewer) < QUIET_SHARE));
    if (quiet) return { instances: fewer, reason: `every signal under ${Math.round(QUIET_SHARE * 100)}% of its target for ${DOWN_MINUTES} minutes` };
  }
  return null;
}
