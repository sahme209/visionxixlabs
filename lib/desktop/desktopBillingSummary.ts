/** Wire-only DTO: keep server billing dependencies out of the desktop build. */
export type DesktopAIAllowance = { available: false } | {
  available: true;
  baseCents: number;
  addOnCents: number;
  poolCents: number;
  usedCents: number;
  heldCents: number;
  includedRemainingCents: number;
  overagePolicy: string;
};

type DesktopAIBudget = { available: false } | {
  available: true;
  limit: { monthlyLimitCents: number; remainingCents: number; warningReached: boolean } | null;
};
type PublicPlanId = "free" | "pro" | "enterprise";
export interface DesktopBillingSnapshot {
  version: 1;
  plan: { available: false } | {
    available: true;
    label: string;
    status: string;
    publicPlanId?: PublicPlanId;
    hasCustomer: boolean;
  };
  allowance: DesktopAIAllowance;
  budget?: DesktopAIBudget;
  canManageBilling: boolean;
}
/** Production services this month, priced per lib/billing/servicePricing.ts. Never per user. */
export type DesktopServiceUsage = { available: false } | {
  available: true;
  services: number;
  freeServices: number;
  listCents: number;
  chargedCents: number;
  reason: "charged" | "before_charging_starts" | "import_grace" | "within_free";
};
/** One prepaid AI credit pack on sale. Prices come from the server catalog, never from the app. */
export interface DesktopCreditPack { sku: string; priceCents: number; creditCents: number; bonusCents: number }
/** One paid add-on the workspace has, as the cockpit's Paid services list shows it. */
export interface DesktopPaidService { key: string; name: string; what: string; status: string; next: string; tone: "active" | "ending" | "ended"; manageHref: string; manageLabel: string }
/** One card payment on the month's receipt, as the cockpit shows it. `listed` = it has its own row in the cockpit's Credit transactions. */
export interface DesktopReceiptLine { id: string; label: string; detail: string; amount: string; listed: boolean }
/** What was paid by card this month (packs and paid add-ons, net of refunds). Kept apart from what the balance paid. */
export interface DesktopCardReceipt {
  /** False when this month's purchases could not be read. */
  read: boolean;
  lines: DesktopReceiptLine[];
  /** Net paid by card; null when unread or one payment can't be confirmed. */
  cardCents: number | null;
  /** Added on invoice this month, paid when the invoice is. */
  invoicedCents: number;
}
/** What "This month so far" needs beyond the usage figures. Absent on older servers. */
export interface DesktopStatementExtras {
  /** Settled AI cost and calls still settling; null when the records could not be read. */
  ai: { settledCents: number; pendingCalls: number } | null;
  /** List-price value of production services not charged this month. */
  savingsCents: number;
  /** Null for members who cannot manage billing. */
  paidServices: DesktopPaidService[] | null;
  credit: { open: boolean; packs: DesktopCreditPack[] };
  /** The card side of the month's receipt. Absent on older servers. */
  receipt?: DesktopCardReceipt;
}
export interface DesktopUsageSummary {
  periodMonth: string;
  /** Accepted members (no per-member charge); null when the count could not be read. Absent on older servers. */
  members?: number | null;
  productionServices?: DesktopServiceUsage;
  aiInvocationCount: number;
  aiInputTokens: number;
  aiOutputTokens: number;
  aiCostCents: number;
  billingSnapshot?: DesktopBillingSnapshot;
  statement?: DesktopStatementExtras;
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const usageFields = ["aiInvocationCount", "aiInputTokens", "aiOutputTokens", "aiCostCents"] as const;
const allowanceFields = ["baseCents", "addOnCents", "poolCents", "usedCents", "heldCents", "includedRemainingCents"] as const;

/** Older servers remain readable. A present malformed extension is never
 * interpreted as a verified plan, available credit or permission. */
export function parseDesktopUsageSummary(value: unknown): DesktopUsageSummary | null {
  if (!record(value) || typeof value.periodMonth !== "string"
    || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.periodMonth)
    || !usageFields.every(key => count(value[key]))) return null;
  const base: DesktopUsageSummary = {
    periodMonth: value.periodMonth,
    aiInvocationCount: value.aiInvocationCount as number,
    aiInputTokens: value.aiInputTokens as number,
    aiOutputTokens: value.aiOutputTokens as number,
    aiCostCents: value.aiCostCents as number,
  };
  if (value.members === null || count(value.members)) base.members = value.members as number | null;
  const services = value.productionServices;
  if (record(services) && services.available === false) base.productionServices = { available: false };
  else if (record(services) && services.available === true && count(services.services) && count(services.freeServices)
    && count(services.listCents) && count(services.chargedCents) && services.chargedCents <= services.listCents
    && typeof services.reason === "string" && ["charged", "before_charging_starts", "import_grace", "within_free"].includes(services.reason)) {
    base.productionServices = { available: true, services: services.services as number, freeServices: services.freeServices as number, listCents: services.listCents as number, chargedCents: services.chargedCents as number, reason: services.reason as "charged" };
  } else if (services !== undefined) base.productionServices = { available: false };
  const statement = parseStatementExtras(value.statement);
  if (statement) base.statement = statement;
  if (value.billingSnapshot === undefined) return base;
  const snapshot = value.billingSnapshot;
  if (!record(snapshot) || snapshot.version !== 1 || typeof snapshot.canManageBilling !== "boolean"
    || !record(snapshot.plan) || typeof snapshot.plan.available !== "boolean"
    || !record(snapshot.allowance) || typeof snapshot.allowance.available !== "boolean") return null;
  const { plan, allowance } = snapshot;
  if (plan.available && (typeof plan.label !== "string" || !plan.label.trim() || plan.label.length > 80
    || typeof plan.status !== "string" || !["trialing", "active", "past_due", "canceled", "no_plan"].includes(plan.status)
    || typeof plan.hasCustomer !== "boolean"
    || (plan.publicPlanId !== undefined && !["free", "pro", "enterprise"].includes(plan.publicPlanId as string)))) return null;
  if (allowance.available && (!allowanceFields.every(key => count(allowance[key]))
    || typeof allowance.overagePolicy !== "string" || allowance.overagePolicy.length > 80)) return null;
  base.billingSnapshot = {
    version: 1,
    canManageBilling: snapshot.canManageBilling,
    plan: plan.available ? {
      available: true,
      label: plan.label as string,
      status: plan.status as string,
      hasCustomer: plan.hasCustomer as boolean,
      ...(plan.publicPlanId ? { publicPlanId: plan.publicPlanId as PublicPlanId } : {}),
    } : { available: false },
    allowance: allowance.available ? {
      available: true,
      baseCents: allowance.baseCents as number,
      addOnCents: allowance.addOnCents as number,
      poolCents: allowance.poolCents as number,
      usedCents: allowance.usedCents as number,
      heldCents: allowance.heldCents as number,
      includedRemainingCents: allowance.includedRemainingCents as number,
      overagePolicy: allowance.overagePolicy as string,
    } : { available: false },
  };
  if (snapshot.budget !== undefined && snapshot.canManageBilling) {
    const budget = snapshot.budget;
    // A bad budget read does not hide independently verified prepaid credits.
    base.billingSnapshot.budget = { available: false };
    if (record(budget) && budget.available === true) {
      const { limit } = budget;
      if (limit === null) base.billingSnapshot.budget = { available: true, limit };
      else if (record(limit) && count(limit.monthlyLimitCents) && count(limit.remainingCents)
        && limit.remainingCents <= limit.monthlyLimitCents && typeof limit.warningReached === "boolean") {
        const { monthlyLimitCents, remainingCents, warningReached } = limit;
        base.billingSnapshot.budget = { available: true, limit: { monthlyLimitCents, remainingCents, warningReached } };
      }
    }
  }
  return base;
}

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;

/** A malformed statement extension is dropped whole: the section then shows without it, never with guessed prices. */
function parseStatementExtras(value: unknown): DesktopStatementExtras | null {
  if (!record(value) || !count(value.savingsCents) || !record(value.credit) || typeof value.credit.open !== "boolean" || !Array.isArray(value.credit.packs)) return null;
  const ai = value.ai === null ? null : record(value.ai) && count(value.ai.settledCents) && count(value.ai.pendingCalls)
    ? { settledCents: value.ai.settledCents, pendingCalls: value.ai.pendingCalls } : undefined;
  if (ai === undefined) return null;
  const packs: DesktopCreditPack[] = [];
  for (const pack of value.credit.packs.slice(0, 12)) {
    if (!record(pack) || !text(pack.sku, 80) || !count(pack.priceCents) || pack.priceCents === 0 || !count(pack.creditCents) || !count(pack.bonusCents)) return null;
    packs.push({ sku: pack.sku, priceCents: pack.priceCents, creditCents: pack.creditCents, bonusCents: pack.bonusCents });
  }
  let paidServices: DesktopPaidService[] | null = null;
  if (value.paidServices !== null) {
    if (!Array.isArray(value.paidServices)) return null;
    paidServices = [];
    for (const row of value.paidServices.slice(0, 50)) {
      if (!record(row) || !text(row.key, 120) || !text(row.name, 120) || !text(row.what, 200) || !text(row.status, 120) || !text(row.next, 400)
        || !["active", "ending", "ended"].includes(row.tone as string) || !text(row.manageHref, 200) || !row.manageHref.startsWith("/control/") || !text(row.manageLabel, 40)) return null;
      paidServices.push({ key: row.key, name: row.name, what: row.what, status: row.status, next: row.next, tone: row.tone as DesktopPaidService["tone"], manageHref: row.manageHref, manageLabel: row.manageLabel });
    }
  }
  const extras: DesktopStatementExtras = { ai, savingsCents: value.savingsCents, paidServices, credit: { open: value.credit.open, packs } };
  const receipt = parseCardReceipt(value.receipt);
  if (receipt) extras.receipt = receipt;
  return extras;
}

/** A malformed receipt is left out whole (the row then doesn't show); it never takes the statement down with it. */
function parseCardReceipt(value: unknown): DesktopCardReceipt | null {
  if (!record(value) || typeof value.read !== "boolean" || !Array.isArray(value.lines) || !count(value.invoicedCents)
    || !(value.cardCents === null || count(value.cardCents))) return null;
  const lines: DesktopReceiptLine[] = [];
  for (const line of value.lines.slice(0, 200)) {
    if (!record(line) || !text(line.id, 120) || !text(line.label, 120) || !text(line.detail, 200) || !text(line.amount, 40) || typeof line.listed !== "boolean") return null;
    lines.push({ id: line.id, label: line.label, detail: line.detail, amount: line.amount, listed: line.listed });
  }
  if (!value.read && (lines.length > 0 || value.cardCents !== null)) return null;
  return { read: value.read, lines, cardCents: value.cardCents as number | null, invoicedCents: value.invoicedCents as number };
}
