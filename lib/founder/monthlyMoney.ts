/**
 * Money by calendar month for the founder (pure): what came in, what went back out as refunds,
 * which workspaces paid, and which paid for the first time. Months are UTC calendar months.
 * Also builds a CSV an accountant can open. Read-only figures; nothing here moves money.
 */

export type MoneySource = "credits" | "usage" | "supporters";
export const SOURCE_TEXT: Record<MoneySource, string> = { credits: "AI credits and add-ons", usage: "Usage billing", supporters: "Founding supporters" };
export const SOURCES: MoneySource[] = ["credits", "usage", "supporters"];

export interface Payment {
  source: MoneySource;
  /** When it was paid (usage billing: when it was sent to Stripe for invoicing). */
  at: string;
  cents: number;
  refundedCents: number;
  /** When the refund happened; a refund without a date counts in the month of the payment. */
  refundedAt: string | null;
  /** Workspace that paid; null for payments not tied to a workspace (founding supporters). */
  org: string | null;
}

export interface MonthRow {
  month: string; label: string;
  grossCents: number; refundedCents: number; netCents: number;
  bySource: Record<MoneySource, number>;
  payingWorkspaces: number; firstTimePayers: number; payments: number;
}

export interface MonthlyMoney {
  months: MonthRow[];
  /** Sums over the months shown. */
  total: { grossCents: number; refundedCents: number; netCents: number; firstTimePayers: number };
  /** Net change of the last full month against the one before; null without both. */
  lastFullMonthChangePct: number | null;
}

export const monthKey = (iso: string) => iso.slice(0, 7);
const LABEL = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** The `count` calendar months ending with the current one, oldest first. */
export function lastMonths(now: Date, count: number): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
}

/**
 * `payments` may reach back further than the months shown: older ones are used only to tell a
 * first-time payer from a returning one.
 */
export function monthlyMoney(payments: Payment[], now: Date, count = 12): MonthlyMoney {
  const keys = lastMonths(now, count);
  const rows = new Map<string, MonthRow & { orgs: Set<string> }>(keys.map((k) => [k, {
    month: k, label: LABEL.format(new Date(`${k}-01T00:00:00Z`)), grossCents: 0, refundedCents: 0, netCents: 0,
    bySource: { credits: 0, usage: 0, supporters: 0 }, payingWorkspaces: 0, firstTimePayers: 0, payments: 0, orgs: new Set<string>(),
  }]));
  const firstPaid = new Map<string, string>();
  for (const p of payments) {
    if (!Number.isFinite(Date.parse(p.at)) || p.cents <= 0) continue;
    if (p.org) { const m = monthKey(p.at); const f = firstPaid.get(p.org); if (!f || m < f) firstPaid.set(p.org, m); }
    const paid = rows.get(monthKey(p.at));
    if (paid) {
      paid.grossCents += p.cents; paid.bySource[p.source] += p.cents; paid.payments++;
      if (p.org) paid.orgs.add(p.org);
    }
    const refund = Math.min(Math.max(0, p.refundedCents), p.cents);
    if (refund > 0) {
      const when = p.refundedAt && Number.isFinite(Date.parse(p.refundedAt)) ? p.refundedAt : p.at;
      const r = rows.get(monthKey(when));
      if (r) r.refundedCents += refund;
    }
  }
  for (const m of firstPaid.values()) { const r = rows.get(m); if (r) r.firstTimePayers++; }
  const months: MonthRow[] = keys.map((k) => {
    const { orgs, ...r } = rows.get(k)!;
    return { ...r, payingWorkspaces: orgs.size, netCents: r.grossCents - r.refundedCents };
  });
  const sum = (f: (r: MonthRow) => number) => months.reduce((t, r) => t + f(r), 0);
  const [prev, last] = months.slice(-3, -1);
  return {
    months,
    total: { grossCents: sum((r) => r.grossCents), refundedCents: sum((r) => r.refundedCents), netCents: sum((r) => r.netCents), firstTimePayers: sum((r) => r.firstTimePayers) },
    lastFullMonthChangePct: prev && last && prev.netCents > 0 ? Math.round(((last.netCents - prev.netCents) / prev.netCents) * 100) : null,
  };
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

/** One line per month, amounts in US dollars with two decimals; the current month is marked as partial. */
export function monthlyMoneyCsv(m: MonthlyMoney, now: Date): string {
  const current = now.toISOString().slice(0, 7);
  const head = ["Month", ...SOURCES.map((s) => `${SOURCE_TEXT[s]} (USD)`), "Gross (USD)", "Refunded (USD)", "Net (USD)", "Payments", "Paying workspaces", "First-time paying workspaces", "Note"];
  const lines = m.months.map((r) => [r.month, ...SOURCES.map((s) => dollars(r.bySource[s])), dollars(r.grossCents), dollars(r.refundedCents), dollars(r.netCents), r.payments, r.payingWorkspaces, r.firstTimePayers, r.month === current ? "Month in progress" : ""].join(","));
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}
