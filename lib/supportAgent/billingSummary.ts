/**
 * V19 Support: a plain-language summary of a customer's own billing state (pure; no I/O).
 *
 * Only facts read from the workspace's billing plan are stated. Nothing here promises what
 * happens next beyond the dates on the plan, and no card or invoice detail is ever shown.
 */
import { PUBLIC_PLAN_CATALOG, publicPlanIdFor } from "@/lib/billing/publicPlanCatalog";

export interface SupportBillingFacts {
  workspaceName: string;
  tier: string;
  status: string;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
}

/** At most this many workspaces are described in one reply. */
export const BILLING_SUMMARY_LIMIT = 5;

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

function planName(tier: string, status: string): string {
  // A plan that isn't active right now still has a paid tier; name the tier it is on.
  const id = publicPlanIdFor(tier, status === "active" || status === "trialing" || status === "past_due" || status === "unpaid" ? "active" : status);
  return PUBLIC_PLAN_CATALOG.find((p) => p.id === id)?.name ?? "Free";
}

/** One sentence about one workspace's billing state. */
export function describeWorkspaceBilling(f: SupportBillingFacts, now: Date): string {
  const name = f.workspaceName || "Your workspace";
  const plan = planName(f.tier, f.status);
  const future = (d: Date | null) => (d && d.getTime() > now.getTime() ? d : null);
  switch (f.status) {
    case "trialing": {
      const ends = future(f.trialEndsAt);
      return ends ? `${name} is on a ${plan} trial that ends on ${day(ends)}.` : `${name} is on a ${plan} trial.`;
    }
    case "past_due":
    case "unpaid":
    case "incomplete":
      return `${name} is on ${plan}, but its last payment didn't go through. An owner or admin can update the card from Usage & billing → Invoices with Manage billing.`;
    case "canceled":
    case "cancelled":
    case "incomplete_expired":
      return `${name}'s paid plan has ended, so it's on the Free plan now.`;
    case "active": {
      if (plan === "Free") return `${name} is on the Free plan, so there's nothing to pay.`;
      const end = future(f.currentPeriodEndsAt);
      if (f.cancelAtPeriodEnd) return end ? `${name} is on ${plan} and is already set to end on ${day(end)}. It keeps its paid features until then.` : `${name} is on ${plan} and is already set to end at the close of the current period.`;
      return end ? `${name} is on ${plan} and its payments are up to date. The next renewal is on ${day(end)}.` : `${name} is on ${plan} and its payments are up to date.`;
    }
    default:
      return `${name} is on the Free plan, so there's nothing to pay.`;
  }
}

/** A short paragraph for a reply, or null when there's nothing to say. */
export function describeBilling(facts: readonly SupportBillingFacts[], now: Date): string | null {
  if (!facts.length) return null;
  const shown = facts.slice(0, BILLING_SUMMARY_LIMIT).map((f) => describeWorkspaceBilling(f, now));
  const more = facts.length > BILLING_SUMMARY_LIMIT ? ` (and ${facts.length - BILLING_SUMMARY_LIMIT} more workspaces)` : "";
  return shown.length === 1
    ? `I checked your account: ${shown[0]}`
    : `I checked the workspaces you own or administer${more}:\n${shown.map((s) => `• ${s}`).join("\n")}`;
}
