/**
 * Revenue movement (pure): for each calendar month, where the change in money from workspaces came
 * from — new workspaces, returning ones, existing ones paying more or less, and ones that stopped
 * paying. Also how much of a year-ago month's paying workspaces' money is still coming in, and how
 * concentrated the money is in the largest customers. Only payments tied to a workspace count;
 * founding-supporter payments are left out. Money here is collected money (credits and usage), not
 * contracted subscription revenue, so single months can be lumpy.
 */
import { lastMonths, monthKey, type Payment } from "./monthlyMoney";

export interface MovementRow {
  month: string;
  newCents: number;
  reactivatedCents: number;
  expansionCents: number;
  /** Negative or zero. */
  contractionCents: number;
  /** Negative or zero. */
  churnedCents: number;
  netChangeCents: number;
  newWorkspaces: number;
  churnedWorkspaces: number;
}

export interface RevenueMovement {
  months: MovementRow[];
  /** Last full month's money from the workspaces that paid in the same month a year earlier, over what they paid then; null without a year of history. */
  yearOverYearKept: number | null;
  /** Share of the last 12 months' money from the largest customer and the five largest; null with no money. */
  concentration: { top1: number; top5: number; workspaces: number } | null;
}

/** Net money per workspace per month, refunds taken off the month of the payment. */
export function byOrgMonth(payments: readonly Payment[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const p of payments) {
    if (!p.org || !Number.isFinite(Date.parse(p.at)) || p.cents <= 0) continue;
    const net = p.cents - Math.min(Math.max(0, p.refundedCents), p.cents);
    if (net <= 0) continue;
    const m = out.get(p.org) ?? new Map<string, number>();
    m.set(monthKey(p.at), (m.get(monthKey(p.at)) ?? 0) + net);
    out.set(p.org, m);
  }
  return out;
}

const prevMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7);
};

export function revenueMovement(payments: readonly Payment[], now: Date, count = 12): RevenueMovement {
  const orgs = byOrgMonth(payments);
  const keys = lastMonths(now, count);
  const months: MovementRow[] = keys.map((month) => {
    const prev = prevMonth(month);
    const row: MovementRow = { month, newCents: 0, reactivatedCents: 0, expansionCents: 0, contractionCents: 0, churnedCents: 0, netChangeCents: 0, newWorkspaces: 0, churnedWorkspaces: 0 };
    for (const series of orgs.values()) {
      const cur = series.get(month) ?? 0, before = series.get(prev) ?? 0;
      if (cur === 0 && before === 0) continue;
      const earlier = [...series.keys()].some((k) => k < prev);
      if (cur > 0 && before === 0) {
        if (earlier) row.reactivatedCents += cur;
        else { row.newCents += cur; row.newWorkspaces++; }
      } else if (cur === 0) { row.churnedCents -= before; row.churnedWorkspaces++; }
      else if (cur > before) row.expansionCents += cur - before;
      else if (cur < before) row.contractionCents += cur - before;
    }
    row.netChangeCents = row.newCents + row.reactivatedCents + row.expansionCents + row.contractionCents + row.churnedCents;
    return row;
  });

  const lastFull = keys.at(-2);
  let yearOverYearKept: number | null = null;
  if (lastFull) {
    const [y, mo] = lastFull.split("-").map(Number);
    const yearAgo = new Date(Date.UTC(y - 1, mo - 1, 1)).toISOString().slice(0, 7);
    let then = 0, nowCents = 0;
    for (const series of orgs.values()) {
      const a = series.get(yearAgo) ?? 0;
      if (a > 0) { then += a; nowCents += series.get(lastFull) ?? 0; }
    }
    yearOverYearKept = then > 0 ? Math.round((nowCents / then) * 1000) / 1000 : null;
  }

  const window = new Set(keys);
  const totals = [...orgs.values()].map((s) => [...s.entries()].filter(([k]) => window.has(k)).reduce((t, [, v]) => t + v, 0)).filter((v) => v > 0).sort((a, b) => b - a);
  const all = totals.reduce((a, b) => a + b, 0);
  const concentration = all > 0 ? { top1: Math.round((totals[0] / all) * 1000) / 1000, top5: Math.round((totals.slice(0, 5).reduce((a, b) => a + b, 0) / all) * 1000) / 1000, workspaces: totals.length } : null;

  return { months, yearOverYearKept, concentration };
}
