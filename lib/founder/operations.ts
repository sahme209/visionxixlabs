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

export interface AttentionItem { tone: "failure" | "attention"; area: "money" | "platform" | "owner"; text: string; href?: string }

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Failure-rate share of finished deployments, rounded to one decimal; null with none finished. */
export function failurePct(failed: number, finished: number): number | null {
  return finished > 0 ? Math.round((failed / finished) * 1000) / 10 : null;
}

const STRIPE_QUIET_DAYS = 14;

/** What needs attention now, failures first. Each line says what happened and what to do. */
export function attentionItems(m: MoneyOps | null, p: PlatformHealth | null, c: ChecklistProgress | null, now: Date): AttentionItem[] {
  const out: AttentionItem[] = [];
  if (m) {
    if (m.openDisputes > 0) out.push({ tone: "failure", area: "money", text: `${plural(m.openDisputes, "card dispute")} open (${usd(m.openDisputeCents)}). Answer it in Stripe before the deadline or the money is lost.`, href: "https://dashboard.stripe.com/disputes" });
    if (m.overdueInvoices > 0) out.push({ tone: "failure", area: "money", text: `${plural(m.overdueInvoices, "invoice")} past due (${usd(m.overdueInvoiceCents)}). Open the invoice in Stripe and follow up with the customer.` });
    if (m.pastDuePlans > 0) out.push({ tone: "attention", area: "money", text: `${plural(m.pastDuePlans, "paid workspace")} with a failed card payment. Stripe retries the card on its retry schedule.` });
    if (m.cancellingPlans > 0) out.push({ tone: "attention", area: "money", text: `${plural(m.cancellingPlans, "workspace")} set to cancel at the end of the period. Worth a short note asking why.` });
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
