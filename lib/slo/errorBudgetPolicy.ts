/**
 * Error-budget policy (pure). An environment opts in with tags:
 *   slo:<target percent>   e.g. slo:99.9  (90 to 99.999)
 *   slo-window:<days>      rolling window, 1..90 (default 30)
 *   slo-gate:off           report only; never block deployments
 * Customers' monitoring reports hourly (good, total) request counts per service. When any service has
 * spent its whole budget in the window, production deployments stop until it recovers (the Google SRE
 * error-budget policy); an audited two-person emergency bypass still works. A fast burn right after a
 * deployment (the last hour spending budget 14.4x faster than allowed, the SRE paging threshold) means
 * the deployment most likely caused it. An owner or admin can reset a service's budget with a reason; from
 * then on, hours that started before the reset no longer count for that service.
 *
 * Two burn alerts, in the multiwindow style of the Google SRE workbook (chapter 5) adapted to hourly samples: a fast
 * burn is the last hour at 14.4x or more (about 2% of a 30-day budget in an hour); a slow burn is the last six hours
 * at 6x or more AND the last hour still at 6x or more (about 5% in six hours, and not already over). The short window
 * keeps an alert from staying on for hours after the cause is fixed.
 */
import { computeSloReport, type SloReport } from "./sloErrorBudget";

export interface SloPolicy { target: number; windowDays: number; gate: boolean }
export interface SloSampleRow { service: string; hourStart: Date; good: number; total: number }
export interface ServiceBudget { service: string; report: SloReport; lastHourBurnRate: number | null; sixHourBurnRate: number | null }
export interface BudgetReset { service: string; resetAt: Date }
export interface BudgetEvaluation { verdict: "healthy" | "burning_fast" | "exhausted" | "no_data"; services: ServiceBudget[]; exhausted: string[]; fastBurning: string[]; slowBurning: string[] }

/** Burn rate that spends a 30-day budget in about two days: page-worthy, and a rollback signal right after a deploy. */
export const FAST_BURN_RATE = 14.4;
/** Too few requests in an hour to say anything about burn. */
export const MIN_HOURLY_REQUESTS = 100;
/** Burn rate over six hours that spends about 5% of a 30-day budget: page-worthy when the last hour agrees. */
export const SLOW_BURN_RATE = 6;
export const SLOW_BURN_HOURS = 6;

export function sloPolicyFor(tags: readonly string[] | null | undefined): SloPolicy | null {
  if (!Array.isArray(tags)) return null;
  const t = tags.find((x) => x.startsWith("slo:"));
  if (!t) return null;
  const pct = Number(t.slice(4));
  if (!Number.isFinite(pct) || pct < 90 || pct > 99.999) return null;
  const w = tags.find((x) => x.startsWith("slo-window:"));
  const days = w ? Number(w.slice(11)) : 30;
  return { target: Math.round(pct * 1000) / 100_000, windowDays: Number.isInteger(days) && days >= 1 && days <= 90 ? days : 30, gate: !tags.includes("slo-gate:off") };
}

/** The latest reset that applies to a service ("*" resets every service), or null. */
export function resetFor(service: string, resets: readonly BudgetReset[] | undefined): Date | null {
  let latest: Date | null = null;
  for (const r of resets ?? []) if ((r.service === service || r.service === "*") && (!latest || r.resetAt > latest)) latest = r.resetAt;
  return latest;
}

export function evaluateErrorBudget(input: { policy: SloPolicy; samples: readonly SloSampleRow[]; now: Date; resets?: readonly BudgetReset[] }): BudgetEvaluation {
  const since = input.now.getTime() - input.policy.windowDays * 86_400_000;
  const lastHour = input.now.getTime() - 3_600_000;
  const byService = new Map<string, SloSampleRow[]>();
  for (const s of input.samples) {
    const at = s.hourStart.getTime();
    if (at < since || at > input.now.getTime()) continue;
    // After a reset, hours that started before it no longer count: the service starts again with a full budget.
    const reset = resetFor(s.service, input.resets);
    if (reset && at < reset.getTime()) continue;
    const list = byService.get(s.service) ?? [];
    list.push(s);
    byService.set(s.service, list);
  }
  const services: ServiceBudget[] = [];
  for (const [service, rows] of [...byService.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const report = computeSloReport({ windowDays: input.policy.windowDays, targetAvailability: input.policy.target, buckets: rows.map((r) => ({ dateKey: r.hourStart.toISOString(), goodCount: r.good, totalCount: r.total })) });
    const recent = rows.filter((r) => r.hourStart.getTime() >= lastHour - 3_600_000);
    const latest = recent.sort((a, b) => b.hourStart.getTime() - a.hourStart.getTime())[0];
    const lastHourBurnRate = latest && latest.total >= MIN_HOURLY_REQUESTS ? ((latest.total - Math.min(latest.good, latest.total)) / latest.total) / (1 - input.policy.target) : null;
    const sixStart = input.now.getTime() - SLOW_BURN_HOURS * 3_600_000;
    const six = rows.filter((r) => r.hourStart.getTime() >= sixStart);
    const sixTotal = six.reduce((n, r) => n + r.total, 0);
    const sixBad = six.reduce((n, r) => n + (r.total - Math.min(r.good, r.total)), 0);
    const sixHourBurnRate = sixTotal >= MIN_HOURLY_REQUESTS ? (sixBad / sixTotal) / (1 - input.policy.target) : null;
    services.push({ service, report, lastHourBurnRate, sixHourBurnRate });
  }
  const exhausted = services.filter((s) => s.report.verdict === "exhausted").map((s) => s.service);
  const fastBurning = services.filter((s) => (s.lastHourBurnRate ?? 0) >= FAST_BURN_RATE).map((s) => s.service);
  const slowBurning = services.filter((s) => !fastBurning.includes(s.service) && (s.sixHourBurnRate ?? 0) >= SLOW_BURN_RATE && (s.lastHourBurnRate ?? 0) >= SLOW_BURN_RATE).map((s) => s.service);
  const verdict = services.length === 0 ? "no_data" : exhausted.length ? "exhausted" : services.some((s) => s.report.verdict === "burning_fast") || fastBurning.length || slowBurning.length ? "burning_fast" : "healthy";
  return { verdict, services, exhausted, fastBurning, slowBurning };
}
