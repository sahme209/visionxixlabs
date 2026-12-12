/**
 * Key SaaS numbers in one place (pure), the ones revenue tools like ChartMogul and Baremetrics lead
 * with: monthly revenue, run rate, revenue per paying workspace, churn, revenue retention, quick
 * ratio and lifetime value. Built from collected workspace money (credits and usage, refunds taken
 * off), not contracted subscriptions, so each number says that. Rates are averaged over the last
 * three full months so one lumpy month doesn't swing them. A number that can't be worked out yet is
 * null with the reason, never 0.
 */
import { lastMonths, type Payment } from "./monthlyMoney";
import { byOrgMonth } from "./revenueMovement";

export const RATE_MONTHS = 3;

export type MetricKey = "mrr" | "runRate" | "arpa" | "payingWorkspaces" | "customerChurn" | "revenueChurn" | "nrr" | "grr" | "quickRatio" | "ltv";
export type MetricUnit = "money" | "count" | "percent" | "ratio";

export interface SaasMetric {
  key: MetricKey;
  label: string;
  unit: MetricUnit;
  /** Cents for money, a fraction (0.05 = 5%) for percent; null when it can't be worked out yet. */
  value: number | null;
  /** The month before, for the numbers that have one. */
  previous: number | null;
  /** What it means, in one plain sentence. */
  definition: string;
  /** Why the value is missing, when it is. */
  missing?: string;
  /** Whether a higher number is better, worse or neither. */
  direction: "up_good" | "up_bad";
}

export interface SaasMetrics {
  /** The last full calendar month the numbers are for (YYYY-MM). */
  month: string;
  /** The full months the rates are averaged over, oldest first. */
  rateMonths: string[];
  metrics: SaasMetric[];
}

interface MonthFacts { revenue: number; paying: number; lostWorkspaces: number; prevPaying: number; prevRevenue: number; keptRevenue: number; keptCapped: number; gains: number; losses: number }

function factsFor(orgs: Map<string, Map<string, number>>, month: string, prev: string): MonthFacts {
  const f: MonthFacts = { revenue: 0, paying: 0, lostWorkspaces: 0, prevPaying: 0, prevRevenue: 0, keptRevenue: 0, keptCapped: 0, gains: 0, losses: 0 };
  for (const series of orgs.values()) {
    const cur = series.get(month) ?? 0, before = series.get(prev) ?? 0;
    f.revenue += cur;
    if (cur > 0) f.paying++;
    if (before > 0) {
      f.prevPaying++;
      f.prevRevenue += before;
      f.keptRevenue += cur;
      f.keptCapped += Math.min(cur, before);
      if (cur === 0) f.lostWorkspaces++;
    }
    if (cur > before) f.gains += cur - before;
    else f.losses += before - cur;
  }
  return f;
}

const sum = (xs: MonthFacts[], k: keyof MonthFacts) => xs.reduce((t, x) => t + x[k], 0);
const round = (n: number, places = 4) => Math.round(n * 10 ** places) / 10 ** places;

export function saasMetrics(payments: readonly Payment[], now: Date): SaasMetrics {
  const orgs = byOrgMonth(payments);
  // The current month is still running; the window ends with the last full month.
  const keys = lastMonths(now, RATE_MONTHS + 2).slice(0, -1);
  const facts = keys.slice(1).map((m, i) => factsFor(orgs, m, keys[i]));
  const last = facts.at(-1)!, before = facts.at(-2)!;
  const month = keys.at(-1)!;

  const arpa = (f: MonthFacts) => (f.paying > 0 ? Math.round(f.revenue / f.paying) : null);
  const prevPaying = sum(facts, "prevPaying"), prevRevenue = sum(facts, "prevRevenue"), losses = sum(facts, "losses");
  const customerChurn = prevPaying > 0 ? round(sum(facts, "lostWorkspaces") / prevPaying) : null;
  const revenueChurn = prevRevenue > 0 ? round((prevRevenue - sum(facts, "keptCapped")) / prevRevenue) : null;
  const nrr = prevRevenue > 0 ? round(sum(facts, "keptRevenue") / prevRevenue) : null;
  const grr = prevRevenue > 0 ? round(sum(facts, "keptCapped") / prevRevenue) : null;
  const quickRatio = losses > 0 ? round(sum(facts, "gains") / losses, 2) : null;
  const lastArpa = arpa(last);
  const ltv = lastArpa !== null && customerChurn !== null && customerChurn > 0 ? Math.round(lastArpa / customerChurn) : null;

  const noPayers = "No workspace paid in the months this is worked out from.";
  const metrics: SaasMetric[] = [
    { key: "mrr", label: "Monthly revenue", unit: "money", value: last.revenue, previous: before.revenue, direction: "up_good", definition: "Money workspaces paid in the last full month, after refunds. Collected money, not contracted subscriptions." },
    { key: "runRate", label: "Annual run rate", unit: "money", value: last.revenue * 12, previous: before.revenue * 12, direction: "up_good", definition: "Monthly revenue times 12: what a year would bring in if every month were like the last one." },
    { key: "payingWorkspaces", label: "Paying workspaces", unit: "count", value: last.paying, previous: before.paying, direction: "up_good", definition: "Workspaces that paid anything in the last full month." },
    { key: "arpa", label: "Revenue per paying workspace", unit: "money", value: lastArpa, previous: arpa(before), direction: "up_good", definition: "Monthly revenue divided by paying workspaces.", ...(lastArpa === null ? { missing: "No workspace paid last month." } : {}) },
    { key: "customerChurn", label: "Customer churn, monthly", unit: "percent", value: customerChurn, previous: null, direction: "up_bad", definition: `Share of paying workspaces that paid nothing the next month, averaged over the last ${RATE_MONTHS} full months.`, ...(customerChurn === null ? { missing: noPayers } : {}) },
    { key: "revenueChurn", label: "Revenue churn, monthly", unit: "percent", value: revenueChurn, previous: null, direction: "up_bad", definition: "Share of last month's money lost the next month from workspaces that paid less or stopped, before counting anyone who paid more.", ...(revenueChurn === null ? { missing: noPayers } : {}) },
    { key: "nrr", label: "Net revenue retention, monthly", unit: "percent", value: nrr, previous: null, direction: "up_good", definition: "What the same paying workspaces paid the next month, over what they paid before. Above 100% means existing customers grow faster than they leave.", ...(nrr === null ? { missing: noPayers } : {}) },
    { key: "grr", label: "Gross revenue retention, monthly", unit: "percent", value: grr, previous: null, direction: "up_good", definition: "Like net revenue retention, but nobody counts for more than they paid before, so it shows only what was kept.", ...(grr === null ? { missing: noPayers } : {}) },
    { key: "quickRatio", label: "Quick ratio", unit: "ratio", value: quickRatio, previous: null, direction: "up_good", definition: "Money gained from new, returning and growing workspaces over money lost from shrinking and leaving ones. Above 4 is strong growth; below 1 means shrinking.", ...(quickRatio === null ? { missing: losses === 0 && sum(facts, "gains") > 0 ? "Nothing was lost in these months, so there is nothing to divide by." : noPayers } : {}) },
    { key: "ltv", label: "Lifetime value", unit: "money", value: ltv, previous: null, direction: "up_good", definition: "Revenue per paying workspace divided by monthly customer churn: what a paying workspace brings in over its life if nothing changes.", ...(ltv === null ? { missing: customerChurn === 0 ? "No paying workspace stopped paying in these months, so a lifetime can't be estimated yet." : lastArpa === null ? "No workspace paid last month." : noPayers } : {}) },
  ];
  return { month, rateMonths: keys.slice(1), metrics };
}
