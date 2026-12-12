/**
 * Monthly investor update (pure): drafts the standard founder letter from recorded numbers only.
 * Every figure comes from the same records the console shows; a part that could not be read is
 * left out with a note rather than guessed. The founder edits the draft before sending it.
 */
import type { BusinessOverview } from "./founderBusiness";
import type { FounderOperations } from "./founderOperations";
import { growthPlan, valuationEstimate } from "./growth";
import { formatUtcDay } from "@/lib/status/statusHistory";
import type { RevenueAtRisk } from "./revenueAtRisk";
import type { RoomToGrow } from "./roomToGrow";
import type { FeatureAdoption } from "./featureAdoption";

/** Account-level signals for the letter; each part is optional and left out when it could not be read. */
export interface InvestorAccounts {
  atRisk?: RevenueAtRisk | null;
  grow?: RoomToGrow | null;
  /** Last full month's money from workspaces that paid in the same month a year earlier, over what they paid then. */
  yearOverYearKept?: number | null;
  /** Feature use over the last 30 days; null when it could not be read. Left out of the letter when not given. */
  adoption?: { adoption: FeatureAdoption; capped: boolean } | null;
}

/** "Product use" lines for the letter: active workspaces and the three most used features, with the month before. */
export function productUseLines(a: FeatureAdoption): string[] {
  if (a.activeWorkspaces === 0) return [];
  const used = a.features.filter((f) => f.read && f.last30 > 0).sort((x, y) => y.last30 - x.last30 || x.label.localeCompare(y.label)).slice(0, 3);
  const lines = [`- ${num(a.activeWorkspaces)} customer workspace${a.activeWorkspaces === 1 ? "" : "s"} deployed or used a V19 feature in the last 30 days`];
  for (const f of used) {
    const pct = Math.round((f.last30 / a.activeWorkspaces) * 100);
    const was = f.prev30 === f.last30 ? "same as the month before" : `${num(f.prev30)} the month before`;
    lines.push(`- ${f.label}: used by ${num(f.last30)} of them (${pct}%), ${was}`);
  }
  // What paying customers rely on most; left out when nobody pays yet or paying customers could not be read.
  const paying = a.payingWorkspaces;
  if (paying !== null && paying > 0) {
    const top = a.features.filter((f) => f.read && (f.paying ?? 0) > 0).sort((x, y) => (y.paying ?? 0) - (x.paying ?? 0) || y.last30 - x.last30 || x.label.localeCompare(y.label))[0];
    if (top) lines.push(`- Paying customers use ${top.label} most: ${num(top.paying ?? 0)} of ${num(paying)} paying workspace${paying === 1 ? "" : "s"}`);
  }
  return lines;
}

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

export function investorUpdate(o: BusinessOverview, ops: FounderOperations | null, now: Date, accounts: InvestorAccounts = {}): InvestorUpdate {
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
    if (accounts.yearOverYearKept != null) lines.push(`- Customers paying a year ago now pay ${Math.round(accounts.yearOverYearKept * 100)}% of what they did then (last full month against the same month a year earlier)`);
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

  if (accounts.adoption !== undefined) {
    const ad = accounts.adoption;
    if (!ad) missing.push("feature use");
    else if (ad.capped) missing.push("feature use (more records than could be counted in full)");
    else {
      const notRead = ad.adoption.features.filter((f) => !f.read).length;
      if (notRead > 0) missing.push(`use of ${notRead} feature${notRead === 1 ? "" : "s"}`);
      const use = productUseLines(ad.adoption);
      if (use.length) lines.push(`## Product use`, ...use, ``);
    }
  }

  lines.push(`## Watching`);
  const watch: string[] = [];
  const risk = accounts.atRisk;
  if (risk) {
    const n = risk.groups.reduce((t, g) => t + g.workspaces, 0);
    if (n > 0) watch.push(`${num(n)} paying workspace${n === 1 ? " shows" : "s show"} a sign of leaving (failed payment, set to cancel, gone quiet, use falling or a feature stopped). Together they paid ${usd(risk.atRiskCents)} in the last 12 months${risk.sharePct === null ? "" : `, ${risk.sharePct}% of paying revenue`}; we are reaching out to each`);
  } else {
    if (ops?.customers?.payingAtRisk) watch.push(`${num(ops.customers.payingAtRisk)} paying workspace${ops.customers.payingAtRisk === 1 ? "" : "s"} at risk; we are reaching out`);
    if (ops?.money?.cancellingPlans) watch.push(`${num(ops.money.cancellingPlans)} workspace${ops.money.cancellingPlans === 1 ? "" : "s"} set to cancel`);
  }
  if (o.support?.unanswered30) watch.push(`${num(o.support.unanswered30)} questions the in-product assistant could not answer; these become docs and product fixes`);
  lines.push(...(watch.length ? watch.map((w) => `- ${w}`) : ["- Nothing unusual this month."]), ``);

  const g = accounts.grow;
  if (g && g.rising.workspaces + g.free.workspaces > 0) {
    lines.push(`## Growing`);
    if (g.rising.workspaces) lines.push(`- ${num(g.rising.workspaces)} paying workspace${g.rising.workspaces === 1 ? "" : "s"} at least doubled ${g.rising.workspaces === 1 ? "its" : "their"} use over the last 4 weeks`);
    if (g.free.workspaces) lines.push(`- ${num(g.free.workspaces)} free workspace${g.free.workspaces === 1 ? " is" : "s are"} in steady weekly use without paying yet; these are this month's upgrade conversations`);
    if (g.leadingFeature) lines.push(`- ${g.leadingFeature.label} is the most used feature for ${num(g.leadingFeature.workspaces)} of the ${num(g.leadingFeature.of)} growing workspaces with feature use recorded`);
    lines.push(``);
  }

  lines.push(`## Asks`, `- Introductions to platform, DevOps or compliance leads at regulated companies (banks, insurers, healthcare).`, `- (Add any other asks here.)`, ``, `Thanks,`, `Samir`);
  return { subject: `V19 update, ${month}`, body: lines.join("\n"), missing };
}
