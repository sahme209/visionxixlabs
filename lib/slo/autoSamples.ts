/**
 * Automatic error budgets (production guard round 2). An environment with an `slo:` tag no longer needs anyone
 * to post samples: every V19 Watch service on it feeds one hourly sample per hour from what V19 already sees.
 *
 *   - its own Watch check runs (each run is one event: good when it passed);
 *   - plus real traffic from V19 Hosting when the service has a Hosting app (each request is one event: good
 *     unless it was a 5xx). With traffic, real users dominate the count; without it, the checks alone decide.
 *
 * Pure: no I/O. Both sources are added, never swapped, so an hour's good and bad counts only ever grow, and
 * re-sending the current hour every few minutes is safe under the store's "never lower failures" rule.
 */

export const HOUR_MS = 3_600_000;
/** Hours sent on each pass: the current hour and the two before it, so a late minute still lands. */
export const AUTO_SLO_HOURS = 3;
/** Sample name for a Watch service, kept apart from samples a team posts itself through the API. */
export const autoServiceName = (watchServiceName: string): string => `${watchServiceName.trim().slice(0, 100)} (V19 Watch)`;

export const hourStartOf = (d: Date): Date => new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS);

export interface CheckRun { at: Date; ok: boolean }
export interface TrafficMinute { at: Date; requests: number; status5xx: number }
export interface HourCount { hourStart: Date; good: number; total: number; requests: number; checkRuns: number }

function bucket<T>(rows: readonly T[], at: (r: T) => Date, from: Date, to: Date): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const r of rows) {
    const t = at(r).getTime();
    if (t < from.getTime() || t > to.getTime()) continue;
    const h = Math.floor(t / HOUR_MS) * HOUR_MS;
    (m.get(h) ?? m.set(h, []).get(h)!).push(r);
  }
  return m;
}

/** Hourly counts for one service from the start of the earliest hour sent up to `now`; hours with no events are left out. */
export function hourlyCounts(input: { now: Date; hours?: number; checks: readonly CheckRun[]; traffic: readonly TrafficMinute[] | null }): HourCount[] {
  const hours = Math.max(1, Math.min(24, input.hours ?? AUTO_SLO_HOURS));
  const from = new Date(hourStartOf(input.now).getTime() - (hours - 1) * HOUR_MS);
  const checks = bucket(input.checks, (c) => c.at, from, input.now);
  const traffic = input.traffic ? bucket(input.traffic, (t) => t.at, from, input.now) : new Map<number, TrafficMinute[]>();
  const out: HourCount[] = [];
  for (let h = from.getTime(); h <= input.now.getTime(); h += HOUR_MS) {
    const tr = traffic.get(h) ?? [];
    const requests = tr.reduce((n, t) => n + Math.max(0, Math.floor(t.requests)), 0);
    const errors = Math.min(requests, tr.reduce((n, t) => n + Math.max(0, Math.floor(t.status5xx)), 0));
    const runs = checks.get(h) ?? [];
    const total = requests + runs.length;
    if (total === 0) continue;
    out.push({ hourStart: new Date(h), good: requests - errors + runs.filter((r) => r.ok).length, total, requests, checkRuns: runs.length });
  }
  return out;
}
