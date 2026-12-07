/**
 * Monthly investor update (pure): drafts the standard founder letter from recorded numbers only.
 * Every figure comes from the same records the console shows; a part that could not be read is
 * left out with a note rather than guessed. The founder edits the draft before sending it.
 */
import type { BusinessOverview } from "./founderBusiness";
import type { FounderOperations } from "./founderOperations";
import { growthPlan, valuationEstimate } from "./growth";
import { formatUtcDay } from "@/lib/status/statusHistory";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents < 10_000 ? 2 : 0 }).format(cents / 100);
const num = (n: number) => n.toLocaleString("en-US");
const signed = (pct: number) => `${pct >= 0 ? "+" : ""}${pct}%`;

export interface InvestorUpdate { subject: string; body: string; missing: string[] }

/** Average week-1 retention across cohorts that have a week 1, as a whole percentage; null with none. */
export function weekOneRetention(rows: ReadonlyArray<{ size: number; retained: Array<number | null> }>): number | null {
  const usable = rows.filter((r) => r.size > 0 && r.retained[1] !== null && r.retained[1] !== undefined);
  const size = usable.reduce((t, r) => t + r.size, 0);
  if (size === 0) return null;
  return Math.round(usable.reduce((t, r) => t + (r.retained[1] as number) * r.size, 0) / size);
}

export function investorUpdate(o: BusinessOverview, ops: FounderOperations | null, now: Date): InvestorUpdate {
  const month = now.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const missing: string[] = [];
  const lines: string[] = [`Hi everyone,`, ``, `Here is the V19 update for ${month}. All numbers come from V19's own billing and product records.`, ``];

  const r = o.revenue, c = o.customers, ai = o.ai;
  lines.push(`## Numbers`);
  if (r) {
    const plan = growthPlan({ mrrListCents: r.mrrListCents, last30Cents: r.last30Cents, previous30Cents: r.previous30Cents, paidWorkspaces: r.paidWorkspaces, activeWorkspaces: c?.funnel.steps[3]?.count ?? 0, aiCostCents: ai?.costCents ?? 0, aiBilledCents: ai?.billedCents ?? 0 });
    const v = valuationEstimate(plan.arrCents, plan.monthlyGrowth, r.paidWorkspaces);
    lines.push(`- Annual run-rate: ${usd(plan.arrCents)} (recurring plans plus the last 30 days collected, x12)`);
    lines.push(`- Revenue, last 30 days: ${usd(r.last30Cents)}${r.changePct === null ? " (first month with revenue)" : ` (${signed(r.changePct)} on the 30 days before)`}`);
    lines.push(`- Paying workspaces: ${num(r.paidWorkspaces)}`);
    lines.push(`- Stage: ${v.stage}. Next milestone: ${v.nextStep.toLowerCase()}.`);
  } else missing.push("revenue");
  if (c) {
    const active = c.funnel.steps[3]?.count ?? 0;
    lines.push(`- Workspaces: ${num(c.workspaces)} (+${num(c.new30)} in 30 days), ${num(active)} active in the last 7 days`);
    const w1 = c.retention ? weekOneRetention(c.retention) : null;
    if (w1 !== null) lines.push(`- Week-1 retention of recent signups: ${w1}%`);
  } else missing.push("customers");
  if (ai) lines.push(`- AI: ${num(ai.calls30)} calls in 30 days${ai.marginPct === null ? "" : `, ${ai.marginPct}% gross margin on billed AI`}`);
  else missing.push("AI usage");
  if (ops?.releases) lines.push(`- Desktop installer downloads to date: ${num(ops.releases.downloadsAllTime)}`);
  if (o.enterprise?.uptime30Percent != null) lines.push(`- Uptime, ${o.enterprise.uptime30Since ? `since ${formatUtcDay(o.enterprise.uptime30Since)} (when hourly checks began)` : "30 days"}: ${o.enterprise.uptime30Percent}%`);
  lines.push(``);

  lines.push(`## Shipped`);
  const shipped = ops?.releases?.recent.filter((x) => now.getTime() - Date.parse(x.publishedAt) <= 31 * 86_400_000) ?? [];
  if (shipped.length) lines.push(`- Desktop releases this month: ${shipped.map((x) => x.version).join(", ")}`);
  if (ops?.platform) lines.push(`- Customers ran ${num(ops.platform.deployments7)} deployments through V19 in the last 7 days`);
  lines.push(`- (Add the main product changes here.)`, ``);

  lines.push(`## Watching`);
  const watch: string[] = [];
  if (ops?.customers?.payingAtRisk) watch.push(`${num(ops.customers.payingAtRisk)} paying workspace${ops.customers.payingAtRisk === 1 ? "" : "s"} at risk; we are reaching out`);
  if (ops?.money?.cancellingPlans) watch.push(`${num(ops.money.cancellingPlans)} workspace${ops.money.cancellingPlans === 1 ? "" : "s"} set to cancel`);
  if (o.support?.unanswered30) watch.push(`${num(o.support.unanswered30)} questions the in-product assistant could not answer; these become docs and product fixes`);
  lines.push(...(watch.length ? watch.map((w) => `- ${w}`) : ["- Nothing unusual this month."]), ``);

  lines.push(`## Asks`, `- Introductions to platform, DevOps or compliance leads at regulated companies (banks, insurers, healthcare).`, `- (Add any other asks here.)`, ``, `Thanks,`, `Samir`);
  return { subject: `V19 update, ${month}`, body: lines.join("\n"), missing };
}
