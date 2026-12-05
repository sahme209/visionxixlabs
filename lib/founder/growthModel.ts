/**
 * Growth model (pure): a month-by-month projection of recurring revenue from five drivers the
 * founder can change, starting from today's recorded numbers. It answers "when does each milestone
 * land if these drivers hold?" and "what acquisition growth would the $100M-a-year goal need by a
 * chosen year?". It is a steering model, not a forecast; every driver is visible and editable.
 */
import { ARR_GOAL_CENTS, MILESTONES_CENTS, REVENUE_MULTIPLE } from "./growth";

export const HORIZON_MONTHS = 120;

export interface Drivers {
  /** Monthly recurring revenue today, in cents. */
  startMrrCents: number;
  /** Paying customers today. */
  startCustomers: number;
  /** New paying customers in the first month of the model. */
  newPerMonth: number;
  /** How fast new customers per month grows, as a fraction per month (0.1 = 10%). */
  acquisitionGrowth: number;
  /** Average monthly revenue from a new customer, in cents. */
  arpaCents: number;
  /** Share of customers (and their revenue) lost each month. */
  churn: number;
  /** Monthly revenue growth from customers who stay (more seats, more usage). */
  expansion: number;
}

export interface ModelMonth { index: number; month: string; mrrCents: number; arrCents: number; customers: number; newCustomers: number }
export interface MilestoneHit { arrCents: number; month: string | null; index: number | null }
export interface ModelResult {
  months: ModelMonth[];
  milestones: MilestoneHit[];
  /** Revenue kept from today's customers after a year, counting churn and expansion, as a fraction. */
  netRevenueRetention: number;
  /** Customers needed at the goal if the average stays where the model ends. */
  customersAtGoal: number | null;
  /** The company value implied at the goal, at the stated multiple. */
  goalValuationCents: number;
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

/** Drivers forced into sane ranges so a typo cannot produce an infinite or negative company. */
export function sanitizeDrivers(d: Drivers): Drivers {
  return {
    startMrrCents: clamp(Math.round(d.startMrrCents), 0, 1e12),
    startCustomers: clamp(Math.round(d.startCustomers), 0, 1e7),
    newPerMonth: clamp(d.newPerMonth, 0, 1e6),
    acquisitionGrowth: clamp(d.acquisitionGrowth, -0.5, 1),
    arpaCents: clamp(Math.round(d.arpaCents), 0, 1e9),
    churn: clamp(d.churn, 0, 0.5),
    expansion: clamp(d.expansion, 0, 0.2),
  };
}

export function monthLabel(start: Date, index: number): string {
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1)).toISOString().slice(0, 7);
}

/** Runs the model for `horizon` months; month 0 is today. */
export function runModel(raw: Drivers, now: Date, horizon = HORIZON_MONTHS): ModelResult {
  const d = sanitizeDrivers(raw);
  let mrr = d.startMrrCents, customers = d.startCustomers;
  const months: ModelMonth[] = [{ index: 0, month: monthLabel(now, 0), mrrCents: mrr, arrCents: mrr * 12, customers, newCustomers: 0 }];
  for (let t = 1; t <= horizon; t++) {
    const fresh = d.newPerMonth * Math.pow(1 + d.acquisitionGrowth, t - 1);
    customers = customers * (1 - d.churn) + fresh;
    mrr = mrr * (1 - d.churn) * (1 + d.expansion) + fresh * d.arpaCents;
    months.push({ index: t, month: monthLabel(now, t), mrrCents: Math.round(mrr), arrCents: Math.round(mrr * 12), customers: Math.round(customers), newCustomers: Math.round(fresh) });
    if (mrr > 1e15) break; // far past any goal; stop before numbers lose meaning
  }
  const milestones = MILESTONES_CENTS.map((m) => {
    const hit = months.find((x) => x.arrCents >= m);
    return { arrCents: m, month: hit?.month ?? null, index: hit?.index ?? null };
  });
  const last = months[months.length - 1];
  const avg = last.customers > 0 ? last.mrrCents / last.customers : d.arpaCents;
  return {
    months, milestones,
    netRevenueRetention: Math.pow((1 - d.churn) * (1 + d.expansion), 12),
    customersAtGoal: avg > 0 ? Math.ceil(ARR_GOAL_CENTS / 12 / avg) : null,
    goalValuationCents: ARR_GOAL_CENTS * REVENUE_MULTIPLE,
  };
}

/**
 * The monthly growth in new customers needed to reach the goal within `months`, with every other
 * driver held (at least one new customer a month). 0 when flat acquisition already gets there; null when even doubling every month would not get there (then the other drivers,
 * usually price or churn, have to change first).
 */
export function requiredAcquisitionGrowth(raw: Drivers, now: Date, months: number): number | null {
  const d = sanitizeDrivers(raw);
  const hits = (g: number) => runModel({ ...d, acquisitionGrowth: g, newPerMonth: Math.max(d.newPerMonth, 1) }, now, months).milestones.at(-1)!.index !== null;
  if (hits(0)) return 0;
  if (!hits(1)) return null;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (hits(mid)) hi = mid; else lo = mid; }
  return Math.ceil(hi * 1000) / 1000;
}

export type ScenarioId = "records" | "steady" | "strong" | "top";
export const SCENARIOS: Record<Exclude<ScenarioId, "records">, { label: string; note: string; acquisitionGrowth: number; churn: number; expansion: number }> = {
  steady: { label: "Steady", note: "New customers grow 5% a month, 3% churn", acquisitionGrowth: 0.05, churn: 0.03, expansion: 0.005 },
  strong: { label: "Strong", note: "New customers grow 10% a month, 2% churn", acquisitionGrowth: 0.1, churn: 0.02, expansion: 0.01 },
  top: { label: "Top decile", note: "New customers grow 15% a month, 1% churn, strong expansion", acquisitionGrowth: 0.15, churn: 0.01, expansion: 0.02 },
};

export interface RecordedStart {
  mrrCents: number;
  payingCustomers: number;
  /** First-time payers in each of the last full months, oldest first. */
  firstTimePayers: number[];
  /** Fallback price when nobody pays yet: the cheapest paid list price. */
  listPriceCents: number;
}

/** Drivers taken from the records where they exist, and labelled assumptions where they do not. */
export function driversFromRecords(r: RecordedStart): { drivers: Drivers; assumed: Array<keyof Drivers> } {
  const assumed: Array<keyof Drivers> = [];
  const recent = r.firstTimePayers.slice(-3);
  const newPerMonth = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
  let acquisitionGrowth = 0.1;
  const first = r.firstTimePayers.find((n) => n > 0);
  const firstIdx = r.firstTimePayers.findIndex((n) => n > 0);
  const lastVal = r.firstTimePayers.at(-1) ?? 0;
  const span = r.firstTimePayers.length - 1 - firstIdx;
  if (first && lastVal > 0 && span >= 2) acquisitionGrowth = Math.round((Math.pow(lastVal / first, 1 / span) - 1) * 1000) / 1000;
  else assumed.push("acquisitionGrowth");
  if (newPerMonth === 0) assumed.push("newPerMonth");
  const arpaCents = r.payingCustomers > 0 && r.mrrCents > 0 ? Math.round(r.mrrCents / r.payingCustomers) : r.listPriceCents;
  if (!(r.payingCustomers > 0 && r.mrrCents > 0)) assumed.push("arpaCents");
  assumed.push("churn", "expansion");
  return {
    drivers: sanitizeDrivers({ startMrrCents: r.mrrCents, startCustomers: r.payingCustomers, newPerMonth: newPerMonth || 1, acquisitionGrowth, arpaCents, churn: 0.02, expansion: 0.01 }),
    assumed,
  };
}
