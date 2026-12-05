/**
 * Cohort retention (pure): workspaces grouped by the calendar month they first paid, and for each
 * later month how much of that first month's money was still coming in, and what share of the
 * cohort still paid at all. This is the table investors ask for first; it shows whether customers
 * stay and grow. Only payments tied to a workspace count, net of refunds. The current month is
 * still running, so its cells are marked partial.
 */
import { lastMonths, type Payment } from "./monthlyMoney";
import { byOrgMonth } from "./revenueMovement";

export interface CohortRow {
  /** The month these workspaces first paid, YYYY-MM. */
  month: string;
  workspaces: number;
  /** What the cohort paid in its first month, in cents. */
  startCents: number;
  /** Index k: money in month k after the first, over startCents. null where the month has not come yet. */
  money: Array<number | null>;
  /** Index k: share of the cohort's workspaces that paid in month k after the first. */
  paying: Array<number | null>;
}

export interface CohortRetention {
  cohorts: CohortRow[];
  /** Index k: money kept across every cohort that has reached month k, weighted by starting money; full months only. */
  averageMoney: Array<number | null>;
  averagePaying: Array<number | null>;
  /** The age (months after the first) that is still running for each cohort: the current month. */
  currentMonth: string;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const monthsBetween = (a: string, b: string) => {
  const [ay, am] = a.split("-").map(Number), [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
};

/** Cohorts that first paid in the last `count` months, oldest first. */
export function cohortRetention(payments: readonly Payment[], now: Date, count = 12): CohortRetention {
  const keys = lastMonths(now, count);
  const current = keys[keys.length - 1];
  const orgs = byOrgMonth(payments);
  const byCohort = new Map<string, Array<Map<string, number>>>();
  for (const series of orgs.values()) {
    const first = [...series.keys()].sort()[0];
    if (!first || !keys.includes(first)) continue;
    const list = byCohort.get(first) ?? [];
    list.push(series);
    byCohort.set(first, list);
  }

  const cohorts: CohortRow[] = keys.filter((k) => byCohort.has(k)).map((month) => {
    const members = byCohort.get(month)!;
    const startCents = members.reduce((t, s) => t + (s.get(month) ?? 0), 0);
    const ages = monthsBetween(month, current);
    const money: Array<number | null> = [], paying: Array<number | null> = [];
    for (let k = 0; k < count; k++) {
      if (k > ages) { money.push(null); paying.push(null); continue; }
      const m = keys[keys.indexOf(month) + k];
      const cents = members.reduce((t, s) => t + (s.get(m) ?? 0), 0);
      money.push(startCents > 0 ? round3(cents / startCents) : null);
      paying.push(round3(members.filter((s) => (s.get(m) ?? 0) > 0).length / members.length));
    }
    return { month, workspaces: members.length, startCents, money, paying };
  });

  const averageMoney: Array<number | null> = [], averagePaying: Array<number | null> = [];
  for (let k = 0; k < count; k++) {
    // Only cohorts whose month k is fully over, so a half-finished month never drags the average.
    const done = cohorts.filter((c) => monthsBetween(c.month, current) > k);
    const start = done.reduce((t, c) => t + c.startCents, 0);
    const kept = done.reduce((t, c) => t + (c.money[k] ?? 0) * c.startCents, 0);
    const ws = done.reduce((t, c) => t + c.workspaces, 0);
    const stay = done.reduce((t, c) => t + (c.paying[k] ?? 0) * c.workspaces, 0);
    averageMoney.push(start > 0 ? round3(kept / start) : null);
    averagePaying.push(ws > 0 ? round3(stay / ws) : null);
  }
  return { cohorts, averageMoney, averagePaying, currentMonth: current };
}
