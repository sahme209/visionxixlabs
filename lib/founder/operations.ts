/**
 * Running the business (pure): turns money and platform records into the short list of things that
 * need attention, most urgent first. Agents act on most of them; the owner only sees what needs
 * money spent, a signature or a decision.
 */
import type { ChecklistProgress } from "./ownerChecklist";

export interface MoneyOps {
  openInvoices: number; openInvoiceCents: number; overdueInvoices: number; overdueInvoiceCents: number;
  pastDuePlans: number; trialsEndingSoon: number; cancellingPlans: number;
  refunds30: number; refunds30Cents: number;
  openDisputes: number; openDisputeCents: number; lostDisputes: number;
  /** Latest Stripe event the service processed; null when none was ever recorded. */
  lastStripeEventAt: string | null; stripeEvents7: number;
  stripeEventTypes7: Array<{ type: string; count: number }>;
}

export interface PlatformHealth {
  deployments7: number; deploymentsFailed7: number; deploymentFailurePct: number | null;
  byConclusion7: Array<{ conclusion: string; count: number }>;
  openDeploymentIncidents: Array<{ severity: string; count: number }>;
  openStatusIncidents: number;
  webhookAttempts7: number; webhookDelivered7: number; webhookGaveUp7: number;
  auditStreams: number; auditStreamsFailing: number;
}

export interface AttentionItem { tone: "failure" | "attention"; area: "money" | "platform" | "customers" | "owner" | "security" | "engine"; text: string; href?: string }

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Failure-rate share of finished deployments, rounded to one decimal; null with none finished. */
export function failurePct(failed: number, finished: number): number | null {
  return finished > 0 ? Math.round((failed / finished) * 1000) / 10 : null;
}

const STRIPE_QUIET_DAYS = 14;

/** What needs attention now, failures first. Each line says what happened and what to do. */
export function attentionItems(m: MoneyOps | null, p: PlatformHealth | null, c: ChecklistProgress | null, now: Date, payingAtRisk = 0, leadsWaitingOverDay = 0): AttentionItem[] {
  const out: AttentionItem[] = [];
  if (leadsWaitingOverDay > 0) out.push({ tone: "attention", area: "customers", text: `${plural(leadsWaitingOverDay, "contact request")} waiting over a day for a reply.`, href: "#contact-requests" });
  if (payingAtRisk > 0) out.push({ tone: "attention", area: "customers", text: `${plural(payingAtRisk, "paying workspace")} at risk. See the reasons under Customer health.`, href: "#customer-health" });
  if (m) {
    if (m.openDisputes > 0) out.push({ tone: "failure", area: "money", text: `${plural(m.openDisputes, "card dispute")} open (${usd(m.openDisputeCents)}). Answer it in Stripe before the deadline or the money is lost.`, href: "https://dashboard.stripe.com/disputes" });
    if (m.overdueInvoices > 0) out.push({ tone: "failure", area: "money", text: `${plural(m.overdueInvoices, "invoice")} past due (${usd(m.overdueInvoiceCents)}). Stripe sent each one with its payment link.`, href: "#billing-follow-ups" });
    if (m.pastDuePlans > 0) out.push({ tone: "attention", area: "money", text: `${plural(m.pastDuePlans, "paid workspace")} with a failed card payment. Stripe retries the card on its retry schedule.`, href: "#billing-follow-ups" });
    if (m.cancellingPlans > 0) out.push({ tone: "attention", area: "money", text: `${plural(m.cancellingPlans, "workspace")} set to cancel at the end of the period.`, href: "#billing-follow-ups" });
    if (m.lastStripeEventAt && now.getTime() - Date.parse(m.lastStripeEventAt) > STRIPE_QUIET_DAYS * 86_400_000) out.push({ tone: "attention", area: "money", text: `No Stripe event received for over ${STRIPE_QUIET_DAYS} days. Check the webhook endpoint in Stripe is still enabled.`, href: "https://dashboard.stripe.com/webhooks" });
  }
  if (p) {
    const critical = p.openDeploymentIncidents.filter((x) => x.severity === "critical" || x.severity === "high").reduce((t, x) => t + x.count, 0);
    if (p.openStatusIncidents > 0) out.push({ tone: "failure", area: "platform", text: `${plural(p.openStatusIncidents, "status page incident")} open. Customers can see it on the status page.`, href: "/status" });
    if (critical > 0) out.push({ tone: "failure", area: "platform", text: `${plural(critical, "high or critical deployment incident")} open across customer workspaces.` });
    if (p.deploymentFailurePct !== null && p.deploymentsFailed7 >= 3 && p.deploymentFailurePct >= 20) out.push({ tone: "attention", area: "platform", text: `${p.deploymentFailurePct}% of deployments failed this week (${p.deploymentsFailed7} of ${p.deployments7}). Look for a common cause.` });
    if (p.webhookGaveUp7 > 0) out.push({ tone: "attention", area: "platform", text: `${plural(p.webhookGaveUp7, "customer webhook")} gave up after every retry this week. The customer's endpoint is probably down.` });
    if (p.auditStreamsFailing > 0) out.push({ tone: "attention", area: "platform", text: `${plural(p.auditStreamsFailing, "audit log stream")} failing to deliver. V19 keeps retrying from where it stopped.` });
  }
  if (c) {
    for (const i of c.overdue) out.push({ tone: "failure", area: "owner", text: `Overdue: ${i.title}.`, href: "#owner-checklist" });
    if (c.openNow.length > 0) out.push({ tone: "attention", area: "owner", text: `${plural(c.openNow.length, "item")} on your own to-do list, starting with: ${c.openNow[0].title}.`, href: "#owner-checklist" });
  }
  return out.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "failure" ? -1 : 1));
}

export interface WorkspaceSignals {
  organizationId: string;
  tier: string | null; planStatus: string | null; cancelAtPeriodEnd: boolean; trialEndsAt: string | null;
  members: number; createdAt: string;
  lastActiveAt: string | null; deployments30: number; failedDeployments30: number; aiCalls30: number;
  openIncidents: number; negativeFeedback30: number;
}

export type HealthBand = "healthy" | "watch" | "at_risk" | "new";
export interface WorkspaceHealth { organizationId: string; score: number; band: HealthBand; reasons: string[]; paying: boolean; tier: string | null; lastActiveAt: string | null; deployments30: number; aiCalls30: number; members: number }

export const HEALTH_LABEL: Record<HealthBand, string> = { healthy: "Healthy", watch: "Watch", at_risk: "At risk", new: "New" };

/** The health reason a plan set to cancel at the end of its period carries. */
export const CANCEL_REASON = "Set to cancel";

/**
 * Customer health per workspace (pure). Starts at 100 and takes points off for each warning sign,
 * so every point lost has a reason the page shows. Workspaces under 14 days old are "new" rather
 * than scored, because they have not had time to settle in.
 */
export function workspaceHealth(w: WorkspaceSignals, now: Date): WorkspaceHealth {
  const reasons: string[] = []; let score = 100;
  const take = (points: number, reason: string) => { score -= points; reasons.push(reason); };
  const days = (iso: string | null) => (iso ? (now.getTime() - Date.parse(iso)) / 86_400_000 : Infinity);
  const paying = w.tier !== null && w.tier !== "free" && (w.planStatus === "active" || w.planStatus === "past_due");
  if (w.planStatus === "past_due") take(30, "Card payment failed");
  if (w.cancelAtPeriodEnd) take(40, CANCEL_REASON);
  const idle = days(w.lastActiveAt);
  if (idle > 30) take(35, w.lastActiveAt ? "No activity for over 30 days" : "Never active");
  // Quiet for two weeks is a warning sign, not healthy: it lands an otherwise clean account in "Watch".
  else if (idle > 14) take(25, "No activity for over 14 days");
  if (w.deployments30 >= 3 && w.failedDeployments30 / w.deployments30 >= 0.3) take(15, "Many failed deployments");
  if (w.openIncidents > 0) take(10, `${w.openIncidents} open incident${w.openIncidents === 1 ? "" : "s"}`);
  if (w.negativeFeedback30 > 0) take(Math.min(15, 5 * w.negativeFeedback30), "Negative feedback");
  if (w.trialEndsAt && days(w.trialEndsAt) > -7 && days(w.trialEndsAt) <= 0 && w.deployments30 === 0) take(15, "Trial ends soon with no deployment yet");
  score = Math.max(0, score);
  const band: HealthBand = days(w.createdAt) < 14 && score >= 60 ? "new" : score >= 80 ? "healthy" : score >= 55 ? "watch" : "at_risk";
  return { organizationId: w.organizationId, score, band, reasons, paying, tier: w.tier, lastActiveAt: w.lastActiveAt, deployments30: w.deployments30, aiCalls30: w.aiCalls30, members: w.members };
}

/** Paying workspaces first, then lowest score, so the ones worth a call are on top. */
export function rankHealth(rows: WorkspaceHealth[]): WorkspaceHealth[] {
  return [...rows].sort((a, b) => Number(b.paying) - Number(a.paying) || a.score - b.score || a.organizationId.localeCompare(b.organizationId));
}
