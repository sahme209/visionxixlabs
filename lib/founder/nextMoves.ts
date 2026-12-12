/**
 * Next moves (pure): turns the company's numbers into a short, ranked list of what to do, split into
 * what V19 is already doing on its own and what needs the founder. Every move says why, with the
 * numbers behind it, and links to the accounts or page where it is acted on. Moves that spend money or
 * contact people personally are always the founder's; V19 only takes the automatic steps it already
 * runs (activation reminders, billing notices, status incidents).
 */
import type { ChannelQuality } from "./channelQuality";
import type { FunnelReport } from "./funnelStages";
import type { TrendSeries } from "./trends";
import type { RevenueMovement } from "./revenueMovement";
import type { ProductUsage } from "./productUsage";
import type { AiEconomics } from "./aiEconomics";
import type { FeedbackReview } from "./feedbackReview";
import type { DependencyBoard } from "./dependencies";
import type { FeatureAdoption } from "./featureAdoption";
import type { LeadingFeature } from "./roomToGrow";

export type MoveArea = "activation" | "revenue" | "retention" | "growth" | "product" | "reliability";
export interface Move {
  id: string;
  who: "v19" | "you";
  /** 1 = do first, 2 = this week, 3 = when there is time. */
  priority: 1 | 2 | 3;
  area: MoveArea;
  title: string;
  detail: string;
  href?: string;
  hrefLabel?: string;
}
export interface MovesInput {
  funnel: FunnelReport | null;
  channels: ChannelQuality | null;
  revenue: { last30Cents: number; previous30Cents: number; changePct: number | null; paidWorkspaces: number } | null;
  aiMarginPct: number | null;
  atRisk: ReadonlyArray<{ label: string; reason: string }>;
  topUnanswered: ReadonlyArray<{ topic: string; example?: string; count: number }>;
  negativeByPage: ReadonlyArray<{ page: string; count: number }>;
  openIncidents: number;
  trends: readonly TrendSeries[] | null;
  remindersOn: boolean;
  /** Revenue movement from Money by month; optional for older callers. */
  movement?: RevenueMovement | null;
  /** Deployments and V19 Hosting across workspaces; optional for older callers. */
  usage?: ProductUsage | null;
  /** AI cost against what was billed, by workspace; optional for older callers. */
  ai?: AiEconomics | null;
  /** Customer feedback over 12 weeks; optional for older callers. */
  feedback?: FeedbackReview | null;
  /** Outside dependencies (vendors V19 runs on); optional for older callers. */
  dependencies?: DependencyBoard | null;
  /** Paying, still-active workspaces whose use clearly fell (last 4 weeks vs the 4 before); optional for older callers. */
  usageFalling?: number | null;
  /** Paying, still-active workspaces whose use at least doubled (last 4 weeks vs the 4 before); optional for older callers. */
  usageRising?: number | null;
  /** The feature most of those rising workspaces use most; null when feature use was not read or none is shared by two. */
  usageRisingFeature?: LeadingFeature | null;
  /** Paying, still-active workspaces that stopped a feature they used regularly; null when feature use was not read. */
  featureStopped?: number | null;
  /** Which V19 features workspaces used, last 30 days vs the 30 before; optional for older callers. */
  adoption?: FeatureAdoption | null;
}
export interface Moves { you: Move[]; v19: Move[] }

export const AREA_LABEL: Record<MoveArea, string> = { activation: "Activation", revenue: "Revenue", retention: "Retention", growth: "Growth", product: "Product", reliability: "Reliability" };
const AREA_RANK: Record<MoveArea, number> = { revenue: 0, retention: 1, reliability: 2, activation: 3, product: 4, growth: 5 };
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const funnelHref = (q: string) => `/founder/funnel?${q}`;
const MIN_CHANNEL_SIGNUPS = 5;
/** Names the feature the rising workspaces lean on, so the offer can start from what they already use. */
const risingFeatureLine = (f: LeadingFeature | null | undefined) => (f && f.workspaces >= 2 ? ` ${f.label} is the most used feature for ${f.workspaces} of the ${f.of} with feature use recorded, so start the conversation there.` : "");

/** Which channel to put more effort into, and which to question, from channels with enough sign-ups. */
export function channelAdvice(c: ChannelQuality | null): Move[] {
  if (!c) return [];
  if (c.signups === 0) return [{ id: "tag-links", who: "you", priority: 3, area: "growth", title: "Tag the links you share", detail: "No sign-up has a recorded source yet. Add utm_source and utm_campaign to every link you post, so this page can tell you which channel brings customers.", href: "/founder/channels", hrefLabel: "Where customers come from" }];
  const eligible = c.channels.filter((x) => x.signups >= MIN_CHANNEL_SIGNUPS && x.deployedPct !== null);
  if (eligible.length < 2) return [{ id: "more-data", who: "you", priority: 3, area: "growth", title: "Not enough sign-ups per channel to compare yet", detail: `Channels are compared once two of them have ${MIN_CHANNEL_SIGNUPS}+ sign-ups. ${c.best ? `So far ${c.best.label} has brought the most paying customers (${c.best.paying}).` : "No channel has brought a paying customer yet."}`, href: "/founder/channels", hrefLabel: "Where customers come from" }];
  // Paying share decides when anyone pays; otherwise deployment share, the earliest sign of a real user.
  const anyPaying = eligible.some((x) => x.paying > 0);
  const score = (x: (typeof eligible)[number]) => (anyPaying ? (x.payingPct ?? 0) * 1000 + (x.deployedPct ?? 0) : (x.deployedPct ?? 0));
  const ranked = [...eligible].sort((a, b) => score(b) - score(a) || b.signups - a.signups);
  const best = ranked[0], worst = ranked[ranked.length - 1];
  if (score(best) === score(worst)) return [];
  const metric = anyPaying ? "became paying customers" : "ran a deployment";
  const share = (x: typeof best) => (anyPaying ? x.payingPct : x.deployedPct) ?? 0;
  return [{
    id: `shift-${best.channel}-${worst.channel}`, who: "you", priority: 2, area: "growth",
    title: `Put more effort into ${best.label}, less into ${worst.label}`,
    detail: `${anyPaying && share(best) === share(worst)
      // Paying share ties, so the deployment share decided it; say that instead of quoting two equal numbers.
      ? `Both turned ${share(best)}% of sign-ups into paying customers, but ${best.deployedPct ?? 0}% of ${best.label} sign-ups ran a deployment (${best.signups} sign-ups) against ${worst.deployedPct ?? 0}% from ${worst.label} (${worst.signups}).`
      : `${share(best)}% of ${best.label} sign-ups ${metric} (${best.signups} sign-ups), against ${share(worst)}% from ${worst.label} (${worst.signups}).`} Shift posting time or any spend toward ${best.label}; any spending stays your call.`,
    href: funnelHref(`channel=${worst.channel}`), hrefLabel: `See ${worst.label} accounts`,
  }];
}

export function nextMoves(i: MovesInput): Moves {
  const you: Move[] = [], v19: Move[] = [];
  const f = i.funnel;
  if (f) {
    const st = (s: string) => f.stages.find((x) => x.stage === s)?.count ?? 0;
    const noRepo = st("no_repository"), noDeploy = st("no_deployment"), quiet = st("quiet"), active = st("active");
    const r = f.reminders;
    if (noRepo + noDeploy > 0) {
      if (i.remindersOn) {
        v19.push({ id: "activation-reminders", who: "v19", priority: 1, area: "activation", title: `Reminding ${plural(noRepo + noDeploy, "stalled workspace")} to finish setup`, detail: `${plural(noRepo, "workspace")} without a repository, ${plural(noDeploy, "workspace")} with a repository but no deployment. ${plural(r.sent30, "reminder")} sent in 30 days; ${plural(r.advanced, "workspace")} moved forward after one. ${r.due > 0 ? `${plural(r.due, "more")} go out on the next daily run.` : "None waiting for the next run."}`, href: funnelHref("stage=no_repository"), hrefLabel: "See stalled accounts" });
      } else {
        you.push({ id: "reminders-off", who: "you", priority: 1, area: "activation", title: "Automatic setup reminders are switched off", detail: `${plural(noRepo + noDeploy, "workspace")} stalled before their first deployment get no reminder while ACTIVATION_NUDGES is off.`, href: funnelHref("stage=no_repository"), hrefLabel: "See stalled accounts" });
      }
    }
    if (r.past > 0) you.push({ id: "past-window", who: "you", priority: 2, area: "activation", title: `Write to ${plural(r.past, "workspace")} stalled past the automatic reminder`, detail: "They were set up weeks ago and never deployed. A short personal note from the founder asking what got in the way recovers more of these than another automatic email.", href: funnelHref("stage=no_deployment"), hrefLabel: "See them" });
    if (f.biggestLeak) {
      const l = f.biggestLeak;
      you.push({ id: "biggest-leak", who: "you", priority: 1, area: "activation", title: `Biggest leak: ${l.from.toLowerCase()} → ${l.to.toLowerCase()}`, detail: `Only ${l.pct}% make this step (${l.converted} of ${l.reached}). Improving this one step moves every number after it, so it is the best place to spend product time this week.`, href: "/founder/funnel", hrefLabel: "Open the funnel" });
    }
    if (active > 0) you.push({ id: "upgrade-prospects", who: "you", priority: i.revenue && i.revenue.paidWorkspaces === 0 ? 1 : 2, area: "revenue", title: `${plural(active, "active workspace")} ${active === 1 ? "is" : "are"} not paying yet`, detail: "They deploy with V19 every week, so they already get value. They are your best upgrade prospects: show them what a paid plan adds for their team.", href: funnelHref("stage=active"), hrefLabel: "See prospects" });
    if (quiet > 0) you.push({ id: "gone-quiet", who: "you", priority: 2, area: "retention", title: `${plural(quiet, "workspace")} deployed, then went quiet`, detail: `No deployment or AI use for more than 14 days. Ask what changed; each one recovered is a customer you already paid to acquire.`, href: funnelHref("stage=quiet"), hrefLabel: "See them" });
  }
  if (i.revenue) {
    const rv = i.revenue;
    if (rv.paidWorkspaces === 0 && rv.last30Cents === 0) you.push({ id: "first-customer", who: "you", priority: 1, area: "revenue", title: "Win the first paying customer", detail: "Nothing has been collected yet. Every valuation step from here depends on revenue, so the first payment matters more than any other number on this page.", href: funnelHref("stage=active"), hrefLabel: "Best prospects" });
    else if (rv.changePct !== null && rv.changePct < 0) you.push({ id: "revenue-down", who: "you", priority: 1, area: "revenue", title: `Revenue fell ${Math.abs(rv.changePct)}% on the month before`, detail: "Check which workspaces paid less: a cancelled plan, a failed payment or lower AI use. The money page breaks it down by month and source.", href: "/founder/money", hrefLabel: "Money by month" });
  }
  if (i.atRisk.length > 0) {
    const billing = i.atRisk.filter((a) => a.reason === "Payment past due" || a.reason === "Cancels at the end of the period").length;
    if (billing > 0) v19.push({ id: "billing-notices", who: "v19", priority: 1, area: "retention", title: `Emailing ${plural(billing, "workspace")} about a payment or cancellation`, detail: "Failed-payment and scheduled-cancellation notices go out automatically every day, each recorded in the audit log.", href: "/founder/automation", hrefLabel: "Done automatically" });
    const idle = i.atRisk.length - billing;
    if (idle > 0) you.push({ id: "idle-paying", who: "you", priority: 1, area: "retention", title: `${plural(idle, "paying workspace")} with no activity in 14 days`, detail: "They pay but stopped using V19, the strongest early sign of a cancellation. Reach out before the next invoice.", href: "/founder/outreach", hrefLabel: "Open the drafted notes" });
  }
  if (i.usageFalling && i.usageFalling > 0) you.push({ id: "usage-falling", who: "you", priority: 2, area: "retention", title: `${plural(i.usageFalling, "paying workspace")} using V19 half as much or less`, detail: "Use in the last 4 weeks fell to half or less of the 4 before, too large a drop to be chance. That often comes before going quiet; ask what changed while they still log in.", href: "/founder/workspaces?filter=usage_falling&sort=paid", hrefLabel: "See them" });
  if (i.featureStopped && i.featureStopped > 0) you.push({ id: "feature-stopped", who: "you", priority: 3, area: "retention", title: `${plural(i.featureStopped, "paying workspace")} stopped a feature ${i.featureStopped === 1 ? "it" : "they"} used regularly`, detail: "Each used a feature at least 3 times in the 30 days before and not at all in the last 30, while still using V19. Ask what replaced it; Reach out today has a draft naming the feature.", href: "/founder/workspaces?filter=feature_stopped&sort=paid", hrefLabel: "See them" });
  if (i.usageRising && i.usageRising > 0) you.push({ id: "usage-rising", who: "you", priority: 3, area: "revenue", title: `${plural(i.usageRising, "paying workspace")} at least doubled ${i.usageRising === 1 ? "its" : "their"} use`, detail: `Use in the last 4 weeks was at least twice the 4 before, too large a rise to be chance. A team growing into V19 is the best moment to offer more environments or approvers and to ask for a reference.${risingFeatureLine(i.usageRisingFeature)}`, href: "/founder/workspaces?filter=usage_rising&sort=paid", hrefLabel: "See them" });
  if (i.aiMarginPct !== null && i.aiMarginPct < 0) you.push({ id: "ai-margin", who: "you", priority: 1, area: "revenue", title: `AI is sold below cost (${i.aiMarginPct}% margin)`, detail: "Each AI call loses money at current prices. Review the model mix or the credit price before usage grows.", href: "/founder/ai", hrefLabel: "AI margins" });
  if (i.openIncidents > 0) v19.push({ id: "incidents", who: "v19", priority: 1, area: "reliability", title: `Handling ${plural(i.openIncidents, "open status incident")}`, detail: "The hourly status check opened it and will post updates and resolve it once checks pass again.", href: "/status", hrefLabel: "Status page" });
  const gap = i.topUnanswered.find((t) => t.count >= 3);
  if (gap) you.push({ id: "answer-gap", who: "you", priority: 2, area: "product", title: `Customers keep asking about "${gap.topic}"`, detail: `${plural(gap.count, "question")} in 30 days that Ask V19 could not answer${gap.example ? `, for example "${gap.example.slice(0, 90)}"` : ""}. A docs page or a product fix closes it for everyone.`, href: "/founder/support", hrefLabel: "Support" });
  const page = i.negativeByPage.find((p) => p.count >= 3);
  if (page) you.push({ id: "fix-page", who: "you", priority: 2, area: "product", title: `Fix ${page.page}`, detail: `${plural(page.count, "frustrated or negative report")} about this page in 30 days.`, href: "/founder/week", hrefLabel: "This week" });
  const signups = i.trends?.find((t) => t.key === "workspaces");
  if (signups && signups.changePct !== null && signups.changePct <= -20) you.push({ id: "signups-slowing", who: "you", priority: 2, area: "growth", title: `New workspaces down ${Math.abs(signups.changePct)}% in 4 weeks`, detail: `${signups.last4} in the last 4 weeks against ${signups.prev4} before. Post where your best channel lives this week.`, href: "/founder/channels", hrefLabel: "Where customers come from" });
  const mv = i.movement;
  if (mv?.concentration && mv.concentration.workspaces >= 2 && mv.concentration.top1 >= 0.4) you.push({ id: "concentration", who: "you", priority: 2, area: "revenue", title: `${Math.round(mv.concentration.top1 * 100)}% of revenue comes from one customer`, detail: "Losing that account would undo most of the year. Keep it close, and put this week's sales effort into the next five customers.", href: "/founder/money", hrefLabel: "Where the money comes from" });
  if (mv?.yearOverYearKept != null && mv.yearOverYearKept < 0.8) you.push({ id: "retention", who: "you", priority: 1, area: "retention", title: `Customers from a year ago now pay ${Math.round(mv.yearOverYearKept * 100)}% of what they did`, detail: "Revenue from existing customers is shrinking, so new sales only refill the bucket. Find out which accounts paid less and why.", href: "/founder/money", hrefLabel: "Where the change came from" });
  const u = i.usage;
  if (u) {
    const finished = u.last30.succeeded + u.last30.failed;
    if (u.successRate !== null && finished >= 5 && u.successRate < 0.8) you.push({ id: "deploy-failures", who: "you", priority: 1, area: "reliability", title: `Only ${Math.round(u.successRate * 100)}% of customer deployments succeeded`, detail: `${plural(u.last30.failed, "deployment")} failed in 30 days. Open the workspaces with the most failures and find out whether V19 or their pipeline is at fault.`, href: "/founder/usage", hrefLabel: "Product usage" });
    if (u.hosting.serversQuiet > 0) you.push({ id: "servers-quiet", who: "you", priority: 2, area: "reliability", title: `${plural(u.hosting.serversQuiet, "customer hosting server")} stopped reporting`, detail: "Active V19 Hosting servers have not checked in for over 10 minutes. The customer may be down without knowing it.", href: "/founder/usage", hrefLabel: "V19 Hosting" });
    if (u.hosting.failed30 >= 3) you.push({ id: "rollout-failures", who: "you", priority: 2, area: "product", title: `${plural(u.hosting.failed30, "hosting rollout")} failed in 30 days`, detail: `Latest reason: ${u.hosting.recentFailures[0]?.reason ?? "none recorded"}. Repeated rollout failures make hosting feel unreliable.`, href: "/founder/usage", hrefLabel: "Latest failed rollouts" });
    if (u.prev30.workspaces >= 5 && u.last30.workspaces <= u.prev30.workspaces * 0.7) you.push({ id: "deployers-dropping", who: "you", priority: 2, area: "retention", title: `Workspaces deploying fell from ${u.prev30.workspaces} to ${u.last30.workspaces}`, detail: "Fewer customers ran a deployment this month than last. Those who stopped are the next cancellations; reach out before they do.", href: "/founder/usage", hrefLabel: "Product usage" });
  }
  you.push(...aiMoves(i.ai ?? null), ...feedbackMoves(i.feedback ?? null));
  you.push(...channelAdvice(i.channels), ...dependencyMoves(i.dependencies ?? null), ...adoptionMoves(i.adoption ?? null));
  // Same priority: money and keeping customers come before reliability, setup, product polish and growth.
  const order = (a: Move, b: Move) => a.priority - b.priority || AREA_RANK[a.area] - AREA_RANK[b.area];
  return { you: you.sort(order).slice(0, 8), v19: v19.sort(order).slice(0, 6) };
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** AI moves: workspaces whose AI cost more than they were billed, and AI calls that were never billed. */
export function aiMoves(ai: AiEconomics | null): Move[] {
  if (!ai) return [];
  const out: Move[] = [];
  const loss = ai.losing.reduce((t, w) => t + w.lossCents, 0);
  const worst = ai.losing[0];
  if (worst && loss >= 100) out.push({ id: "ai-losing-workspaces", who: "you", priority: 2, area: "revenue", title: `${plural(ai.losing.length, "workspace")} cost more in AI than ${ai.losing.length === 1 ? "it" : "they"} paid`, detail: `${dollars(loss)} lost in 30 days. The biggest gap is ${dollars(worst.lossCents)} on one workspace over ${plural(worst.calls, "call")}. Check its model choice or move it to a plan that covers its use.`, href: `/founder/workspaces/${encodeURIComponent(worst.org)}`, hrefLabel: "Open the biggest gap" });
  const u = ai.unsettled;
  if (u.failed >= 5 || u.costCents >= 500) out.push({ id: "ai-unbilled", who: "you", priority: 2, area: "revenue", title: `${plural(u.calls, "AI call")} not billed yet`, detail: `${dollars(u.costCents)} of provider cost has no charge against it yet${u.failed > 0 ? `: ${plural(u.failed, "call")} failed to bill${u.calls > u.failed ? `, ${plural(u.calls - u.failed, "call")} still pending` : ""}` : ", all still pending"}. Failed billing means V19 paid for usage nobody was charged for.`, href: "/founder/ai", hrefLabel: "AI margins" });
  const cost = ai.last30.costCents, prevCost = ai.prev30.costCents, billed = ai.last30.billedCents, prevBilled = ai.prev30.billedCents;
  if (prevCost >= 1_000 && prevBilled > 0 && cost >= prevCost * 1.5 && billed / prevBilled < (cost / prevCost) * 0.8) out.push({ id: "ai-cost-outpacing", who: "you", priority: 2, area: "revenue", title: `AI cost grew ${Math.round((cost / prevCost - 1) * 100)}%, billing only ${Math.round((billed / prevBilled - 1) * 100)}%`, detail: `Provider cost went from ${dollars(prevCost)} to ${dollars(cost)} in 30 days. If this continues, margin shrinks with every new customer.`, href: "/founder/ai", hrefLabel: "Cost by model" });
  return out;
}

/** Feedback moves: frustration rising in the last 4 weeks, and a word frustrated customers keep repeating. */
export function feedbackMoves(fb: FeedbackReview | null): Move[] {
  if (!fb) return [];
  const out: Move[] = [];
  const sum = (ws: FeedbackReview["weekly"]) => ws.reduce((t, w) => ({ total: t.total + w.happy + w.neutral + w.frustrated, frustrated: t.frustrated + w.frustrated }), { total: 0, frustrated: 0 });
  const last = sum(fb.weekly.slice(-4)), before = sum(fb.weekly.slice(-8, -4));
  if (last.frustrated >= 3 && last.total >= 5 && before.total >= 5) {
    const now = last.frustrated / last.total, then = before.frustrated / before.total;
    if (now - then >= 0.15) out.push({ id: "frustration-rising", who: "you", priority: 2, area: "product", title: `Frustrated feedback rose to ${Math.round(now * 100)}% from ${Math.round(then * 100)}%`, detail: `${plural(last.frustrated, "frustrated message")} in the last 4 weeks. Read them together: a recent release or one broken page usually explains most of it.`, href: "/founder/feedback?sentiment=frustrated", hrefLabel: "Read frustrated feedback" });
  }
  const theme = fb.themes.find((t) => t.count >= 3);
  if (theme) out.push({ id: "feedback-theme", who: "you", priority: 2, area: "product", title: `Frustrated customers keep mentioning "${theme.word}"`, detail: `${plural(theme.count, "frustrated message")} in the last 12 weeks use this word. One fix here answers all of them.`, href: "/founder/feedback?sentiment=frustrated", hrefLabel: "Read them" });
  return out;
}

/**
 * Outside-dependency moves for the founder home: only steps that are past due, due within 30 days or
 * need the founder himself, at most two, each linking to the dependency page. High-risk items without a
 * date stay on that page so the home list is not crowded with long-running plans.
 */
export function dependencyMoves(board: DependencyBoard | null): Move[] {
  if (!board) return [];
  const out: Move[] = [];
  for (const m of board.moves) {
    if (out.length === 2) break;
    if (m.urgency !== "overdue" && m.urgency !== "soon" && m.urgency !== "samir") continue;
    const d = m.dep, days = m.daysLeft;
    const when = d.due && days !== null ? (days < 0 ? `${d.due.what} ${plural(-days, "day")} ago` : days === 0 ? `${d.due.what} today` : `${d.due.what} in ${plural(days, "day")}`) : null;
    out.push({
      id: `dependency-${d.id}`, who: "you",
      priority: m.urgency === "overdue" || (days !== null && days <= 7) ? 1 : 2,
      area: "reliability",
      title: when ? `${d.name}: ${when}` : `${d.name} needs your step`,
      detail: d.next,
      href: "/founder/dependencies", hrefLabel: "Outside dependencies",
    });
  }
  return out;
}

const listNames = (names: readonly string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * Feature adoption moves: the feature whose use fell the most (at least 3 workspaces before, at least
 * half gone), and features no customer touched in 60 days once there are enough active workspaces to
 * say so. Features whose records could not be read never count as dropped or unused.
 */
export function adoptionMoves(a: FeatureAdoption | null): Move[] {
  if (!a) return [];
  const out: Move[] = [];
  const href = "/founder/usage#adoption-heading";
  const dropped = a.features
    .filter((f) => f.read && f.prev30 >= 3 && f.last30 <= f.prev30 * 0.5)
    .sort((x, y) => (y.prev30 - y.last30) - (x.prev30 - x.last30))[0];
  if (dropped) out.push({ id: `adoption-drop-${dropped.id}`, who: "you", priority: 2, area: "product", title: `${dropped.label} use fell from ${plural(dropped.prev30, "workspace")} to ${dropped.last30}`, detail: `${plural(dropped.stopped.length, "workspace")} used it in the 30 days before and not since. A recent change may have broken or hidden it; ask one of them what happened.`, href, hrefLabel: "See who stopped" });
  const unused = a.unused;
  if (a.activeWorkspaces >= 5 && unused.length >= 2) out.push({ id: "adoption-unused", who: "you", priority: 3, area: "product", title: `${plural(unused.length, "feature")} no customer used in 60 days`, detail: `${listNames(unused)}. ${plural(a.activeWorkspaces, "workspace")} were active, so this is not a quiet month. Show them in onboarding or the changelog, or stop building on them until someone asks.`, href, hrefLabel: "Feature adoption" });
  return out;
}
