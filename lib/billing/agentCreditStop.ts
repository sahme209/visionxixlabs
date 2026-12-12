/**
 * What the Agent shows when a step stops for money. Pure.
 *
 * The first paid moment most people meet is the Agent stopping because the workspace doesn't have
 * enough AI credit for the next step. It used to look like a failure ("the service reported a request failure") and sent
 * people away to Settings, so the task was lost. This kernel turns it into an offer that follows
 * the purchase rules in the 2026-12-07 memo (https://claude.ai/artifact/P8pYW4RYV1Tqfr5HKmFm7s):
 * the work first, the price in dollars, paying resumes the same request, the cheaper way beside
 * it, and the risk removed in writing.
 *
 * It never invents a number: a figure that could not be read is left out, never shown as zero.
 * Prices come from the server's pack list; nothing here sets a price.
 */
import { AI_RATE_CARD } from "./aiRateCard";
import { suggestCreditPack, type CreditPackLike } from "./creditSuggestion";

export const CREDIT_STOP_CODES = ["workspace_ai_credit_pool_exhausted", "workspace_ai_credit_budget_exceeded", "workspace_ai_invoice_overdue"] as const;
export type CreditStopCode = typeof CREDIT_STOP_CODES[number];

export function isCreditStop(code: string): code is CreditStopCode {
  return (CREDIT_STOP_CODES as readonly string[]).includes(code);
}

export interface CreditStopInput {
  code: CreditStopCode;
  /** AI balance left and used this month, in cents; null when the balance could not be read. */
  balance: { leftCents: number; usedCents: number } | null;
  /** The workspace's monthly AI limit, when one is set and readable. */
  monthlyLimitCents: number | null;
  packs: readonly CreditPackLike[];
  /** Owner or admin who may buy credit or pay invoices. */
  canManageBilling: boolean;
  /** Credit purchases are open on this server. */
  purchasesOpen: boolean;
  now: Date;
  /** What stopped: a chat request (default) or a background goal. Only changes the words. */
  work?: "request" | "goal";
}

export type CreditStopAction =
  | { kind: "buy"; sku: string; priceCents: number; label: string; why: string }
  | { kind: "cockpit"; href: string; label: string }
  | { kind: "ask"; text: string };

export interface CreditStopOffer {
  title: string;
  /** What happened to the work, in one or two sentences. */
  lead: string;
  action: CreditStopAction;
  /** A cheaper or free way, shown beside the paid one. Null when there is none to offer honestly. */
  otherWay: string | null;
  /** The risk removed, said where the person clicks. */
  assurance: string | null;
}

export const usdCents = (cents: number): string => {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars.toLocaleString("en-US")}` : `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** With an own key V19 takes a 10% fee instead of 1.5x the provider price, so a balance lasts this many times longer. */
export const OWN_KEY_STRETCH = Math.round(AI_RATE_CARD.marginMultiplier / 0.1);

const OWN_KEY_LINE = `Cheaper way: with your own Anthropic or OpenAI key, the first $50 of use each month has no fee and after that your balance pays only V19's 10% fee, so it lasts about ${OWN_KEY_STRETCH} times longer.`;
const BILLING_HREF = "/control/usage-billing";
const INVOICES_HREF = "/control/usage-billing?tab=invoices";

export function creditStopOffer(input: CreditStopInput): CreditStopOffer {
  const { code, balance, canManageBilling } = input;

  if (code === "workspace_ai_invoice_overdue") {
    return {
      title: "AI work is paused for an unpaid invoice",
      lead: "A V19 invoice for this workspace is past due, so I stopped before this step. Nothing was charged, and deployments are not affected.",
      action: canManageBilling
        ? { kind: "cockpit", href: INVOICES_HREF, label: "Pay the invoice" }
        : { kind: "ask", text: "A workspace owner or admin can pay it from Usage & billing. Your request is kept here." },
      otherWay: null,
      assurance: canManageBilling ? "Once it's paid, come back and continue where I stopped." : null,
    };
  }

  if (code === "workspace_ai_credit_budget_exceeded") {
    const limit = input.monthlyLimitCents;
    return {
      title: "This month's AI limit is reached",
      lead: `${limit !== null ? `Your workspace caps AI at ${usdCents(limit)} a month` : "Your workspace has a monthly AI limit"}, and this step would go past it. I stopped before it, so nothing was charged.`,
      action: canManageBilling
        ? { kind: "cockpit", href: BILLING_HREF, label: "Change the limit" }
        : { kind: "ask", text: "A workspace owner or admin can raise the limit in Usage & billing. Your request is kept here." },
      otherWay: "Or wait: the limit starts again on the 1st of next month (UTC).",
      assurance: "The limit is yours. V19 never raises it on its own.",
    };
  }

  // Not enough credit for this step. The balance may not be zero: the step's hold can be larger than what's left.
  const left = balance ? ` You have ${usdCents(balance.leftCents)} left, less than this step needs.` : "";
  const lead = `Your workspace doesn't have enough AI credit for this step, so I stopped before it and nothing was charged.${left}`;
  const assurance = `Paid credit never expires, unused credit is refundable for ${AI_RATE_CARD.refundWindowDays} days, and nothing renews. You're never charged more than you prepay.`;
  const packs = [...input.packs].sort((a, b) => a.priceCents - b.priceCents);
  const kept = input.work === "goal" ? "The goal and its to-do list are kept" : "Your request is kept";
  const goOn = input.work === "goal" ? "press Keep going" : "continue";

  if (!canManageBilling || !input.purchasesOpen || packs.length === 0) {
    return {
      title: "Not enough AI credit",
      lead,
      action: { kind: "ask", text: !input.purchasesOpen || packs.length === 0
        ? `Credit can't be bought here right now. ${kept}; ${goOn} once your workspace has credit.`
        : `A workspace owner or admin can add credit from Settings → Usage & billing. ${kept} here; ${goOn} once they have.` },
      otherWay: OWN_KEY_LINE,
      assurance: null,
    };
  }

  const suggestion = balance ? suggestCreditPack({ usedCents: balance.usedCents, leftCents: balance.leftCents, now: input.now, packs }) : null;
  const pack = packs.find((candidate) => candidate.sku === suggestion?.sku) ?? packs[0];
  const total = pack.creditCents + pack.bonusCents;
  const why = suggestion
    ? `${suggestion.reason.replace(/\.$/, "")}.`
    : `The smallest pack: ${usdCents(total)} of AI credit${pack.bonusCents > 0 ? `, including ${usdCents(pack.bonusCents)} bonus` : ""}.`;
  return {
    title: "Not enough AI credit",
    lead,
    action: { kind: "buy", sku: pack.sku, priceCents: pack.priceCents, label: `Add ${usdCents(pack.priceCents)} of credit`, why },
    otherWay: OWN_KEY_LINE,
    assurance,
  };
}

/**
 * Has paid credit arrived since the stop? Compares the balance read when the card opened with a
 * later read. Only a larger paid top-up total counts, so a released hold never looks like a payment.
 */
export function creditArrived(before: { addOnCents: number } | null, after: { addOnCents: number } | null): boolean {
  return Boolean(before && after && after.addOnCents > before.addOnCents);
}

/**
 * Work that runs while nobody is watching (background goals, routines) stops for the same reasons.
 * The email and the panel say what stopped in plain words, never "out of credits" (the refusal
 * fires whenever the next hold is larger than what is left, not only at zero), and where to fix it.
 */
export const BACKGROUND_CREDIT_STOP_TEXT: Readonly<Record<CreditStopCode, string>> = {
  workspace_ai_credit_pool_exhausted: "The workspace doesn't have enough AI credit for the next step.",
  workspace_ai_credit_budget_exceeded: "The workspace's monthly AI limit is reached.",
  workspace_ai_invoice_overdue: "AI is paused until an overdue invoice is paid.",
};

/** The way back for background work, after the credit stop. `resume` names the button that sets the work going again. */
export function backgroundCreditStopNext(code: CreditStopCode, resume: string): string {
  const fix = code === "workspace_ai_credit_pool_exhausted"
    ? "Add credit in the V19 desktop app (it is offered right where the work stopped) or in the cockpit under Usage and billing"
    : code === "workspace_ai_credit_budget_exceeded"
      ? "An owner or admin can raise the monthly limit in the cockpit under Usage and billing"
      : "An owner or admin can pay the invoice in the cockpit under Usage and billing";
  return `${fix}, then press ${resume}. It picks up where it stopped; nothing is charged while it waits.`;
}
