/**
 * Add-on catalog — Phase 386.
 *
 * Source-of-truth for purchasable top-ups. The DB ledger
 * (AddOnPurchase) records the workspace transaction; the catalog
 * lives in code so we can ship + tune SKUs without a migration.
 *
 * Three categories: AI credit packs, seat packs, connector packs.
 * Prepaid AI credits never expire (validFor="permanent", user decision
 * 2026-11-08); seats + connectors also persist (validFor="permanent").
 *
 * Pricing intent: one versioned rate card (`aiRateCard.ts`). A pack credits
 * its full price as prepaid balance (customer-price cents); usage is debited
 * at 1.5x provider cost, so the customer price is 1.5x the provider-cost
 * budget it buys. The margin is applied once, at debit, never in the pack. The smallest pack equals the $10 minimum
 * top-up. Every organization may buy every credit pack.
 */

import type { PricingPlan, PlanTier } from "./planRegistry";
import { AI_RATE_CARD, deliveredCreditCentsForPrice, providerCostBudgetCentsForPrice } from "./aiRateCard";
import { MANAGED_SERVER, MANAGED_SERVER_SIZES } from "@/lib/hosting/managedServers";
import { AUDITOR_ROOM } from "./paidAddOns";
import { SEALED_ARCHIVE } from "@/lib/audit/sealedArchive";

/** "services": a one-time paid add-on such as the Auditor Room. It delivers no AI credit. */
export type AddOnCategory = "ai_credits" | "seats" | "connectors" | "services";
export type AddOnValidity = "current_month" | "permanent";

export interface AddOnPackageDef {
  sku: string;
  displayName: string;
  category: AddOnCategory;
  /** Operator-facing one-liner. */
  tagline: string;
  priceCents: number;
  /** Delivered AI credits in cents (USD). 0 when category !== "ai_credits". */
  deliveredAICreditsCents: number;
  /** Extra seats. 0 when category !== "seats". */
  deliveredSeats: number;
  /** Extra connectors. 0 when category !== "connectors". */
  deliveredConnectors: number;
  validFor: AddOnValidity;
  /**
   * Bonus AI credits added on top for larger packs (owner-approved 2026-11-29). Bonus credits are
   * a separate ledger row that expires BONUS_CREDIT_VALIDITY_MONTHS after payment and is spent
   * before paid credits; paid credits never expire. 0 for packs without a bonus.
   */
  bonusAICreditsCents?: number;
  /** Which plan tiers can buy this. Enterprise is always allowed; the array gates non-enterprise. */
  allowedTiers: ReadonlyArray<PlanTier>;
}

const ALL_SELF_SERVICE_TIERS: ReadonlyArray<PlanTier> = ["starter", "growth", "business"];
const fmt = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export const BONUS_CREDIT_VALIDITY_MONTHS = 12;
/** Ledger SKU for bonus credits; never sold on its own. */
export const BONUS_CREDIT_SKU = "ai_credits_bonus";

function creditPack(sku: string, size: string, priceCents: number, bonusCents = 0): AddOnPackageDef {
  const delivered = deliveredCreditCentsForPrice(priceCents);
  const providerBudget = providerCostBudgetCentsForPrice(priceCents);
  return {
    sku,
    displayName: `AI credits · ${size}`,
    category: "ai_credits",
    tagline: `Prepay ${fmt(priceCents)} once for ${fmt(delivered)} of AI usage at rate card ${AI_RATE_CARD.version} (${fmt(providerBudget)} of provider cost). Never expires.${bonusCents ? ` Plus ${fmt(bonusCents)} bonus credit, valid ${BONUS_CREDIT_VALIDITY_MONTHS} months.` : ""}`,
    ...(bonusCents ? { bonusAICreditsCents: bonusCents } : {}),
    priceCents,
    deliveredAICreditsCents: delivered,
    deliveredSeats: 0,
    deliveredConnectors: 0,
    validFor: "permanent",
    allowedTiers: ALL_SELF_SERVICE_TIERS,
  };
}

// $10 / $40 / $150 of balance = $6.66 / $26.66 / $100.00 of provider cost.
const AI_CREDITS_SMALL = creditPack("ai_credits_small", "small", AI_RATE_CARD.minimumTopUpCents);
const AI_CREDITS_MEDIUM = creditPack("ai_credits_medium", "medium", 4000);
const AI_CREDITS_LARGE = creditPack("ai_credits_large", "large", 15000);
// Bonus packs (owner-approved 2026-11-29): +5%, +10%, +15%.
const AI_CREDITS_500 = creditPack("ai_credits_500", "$500", 50_000, 2_500);
const AI_CREDITS_2000 = creditPack("ai_credits_2000", "$2,000", 200_000, 20_000);
const AI_CREDITS_10000 = creditPack("ai_credits_10000", "$10,000", 1_000_000, 150_000);

// Annual commitments (owner-approved 2026-11-29): bought by click like any pack; the full amount is
// prepaid credit for services and AI (never expires while the account is active), plus a bonus on
// the larger tiers. A commitment marks the workspace as a company customer for 12 months.
const COMMITMENT_5000 = { ...creditPack("commitment_5000", "annual commitment $5,000", 500_000), displayName: "Annual commitment · $5,000" };
const COMMITMENT_25000 = { ...creditPack("commitment_25000", "annual commitment $25,000", 2_500_000, 250_000), displayName: "Annual commitment · $25,000" };
const COMMITMENT_100000 = { ...creditPack("commitment_100000", "annual commitment $100,000", 10_000_000, 2_000_000), displayName: "Annual commitment · $100,000" };
export const COMMITMENT_SKUS = ["commitment_5000", "commitment_25000", "commitment_100000"] as const;
export const isCommitmentSku = (sku: string) => (COMMITMENT_SKUS as readonly string[]).includes(sku);

/** Historical/ledger-only: bonus rows reference this so findAddOn reads them. Not offered. */
const AI_CREDITS_BONUS: AddOnPackageDef = {
  sku: BONUS_CREDIT_SKU, displayName: "AI credits · bonus", category: "ai_credits",
  tagline: "Bonus credit from a larger pack. Expires after 12 months; spent before paid credit.",
  priceCents: 0, deliveredAICreditsCents: 0, deliveredSeats: 0, deliveredConnectors: 0, validFor: "permanent", allowedTiers: [],
};

const SEAT_ADDON: AddOnPackageDef = {
  sku: "seat_addon",
  displayName: "Extra seat",
  category: "seats",
  tagline: "One extra user seat — billed monthly until cancelled.",
  priceCents: 2000,                  // $20 / mo
  deliveredAICreditsCents: 0,
  deliveredSeats: 1,
  deliveredConnectors: 0,
  validFor: "permanent",             // monthly subscription line item (kept active)
  allowedTiers: ["starter", "growth", "business"],
};

const CONNECTOR_ADDON: AddOnPackageDef = {
  sku: "connector_addon",
  displayName: "Extra connector",
  category: "connectors",
  tagline: "One extra third-party connector — billed monthly until cancelled.",
  priceCents: 3000,                  // $30 / mo
  deliveredAICreditsCents: 0,
  deliveredSeats: 0,
  deliveredConnectors: 1,
  validFor: "permanent",
  allowedTiers: ["starter", "growth", "business"],
};

/**
 * Auditor Room (paid add-on, memo 2026-12-05). Bought from Audit & security only, and only when
 * V19_PAID_ADDONS=on. It is never offered as a credit pack and delivers no credit, so it never
 * changes the prepaid balance; a refund closes the room.
 */
const AUDITOR_ROOM_ADDON: AddOnPackageDef = {
  sku: AUDITOR_ROOM.sku,
  displayName: "Auditor Room",
  category: "services",
  tagline: `A read-only room for your auditor for one framework and period, open ${AUDITOR_ROOM.openDays} days. Paid once, no renewal.`,
  priceCents: AUDITOR_ROOM.priceCents,
  deliveredAICreditsCents: 0,
  deliveredSeats: 0,
  deliveredConnectors: 0,
  validFor: "permanent",
  allowedTiers: ["starter", "growth", "business"],
};

/**
 * V19-run hosting servers: one purchase buys 30 days of one server. Like the Auditor Room these
 * are "services" rows that deliver no credit, paid once by card, never renewed automatically.
 */
const MANAGED_SERVER_ADDONS: AddOnPackageDef[] = MANAGED_SERVER_SIZES.map((s) => ({
  sku: s.sku,
  displayName: `V19 server, ${s.label}`,
  category: "services",
  tagline: `${s.vcpus} vCPU, ${s.memoryGb} GB memory, ${s.diskGb} GB disk, run by V19 for ${MANAGED_SERVER.periodDays} days. No automatic renewal.`,
  priceCents: s.priceCents,
  deliveredAICreditsCents: 0,
  deliveredSeats: 0,
  deliveredConnectors: 0,
  validFor: "permanent",
  allowedTiers: ["starter", "growth", "business"],
}));

/**
 * Sealed 7-year archive: one purchase buys 12 months of archiving new sealed audit windows into
 * V19's write-once storage. Like the other services it delivers no credit and never renews itself.
 */
const SEALED_ARCHIVE_ADDON: AddOnPackageDef = {
  sku: SEALED_ARCHIVE.sku,
  displayName: "Sealed 7-year archive",
  category: "services",
  tagline: `Every sealed audit window kept write-once for ${SEALED_ARCHIVE.retainYears} years in V19's locked storage, archiving for 12 months. No automatic renewal.`,
  priceCents: SEALED_ARCHIVE.priceCents,
  deliveredAICreditsCents: 0,
  deliveredSeats: 0,
  deliveredConnectors: 0,
  validFor: "permanent",
  allowedTiers: ["starter", "growth", "business"],
};

export const ADD_ON_CATALOG: ReadonlyArray<AddOnPackageDef> = [
  AI_CREDITS_SMALL,
  AI_CREDITS_MEDIUM,
  AI_CREDITS_LARGE,
  AI_CREDITS_500,
  AI_CREDITS_2000,
  AI_CREDITS_10000,
  COMMITMENT_5000,
  COMMITMENT_25000,
  COMMITMENT_100000,
  AI_CREDITS_BONUS,
  { ...AI_CREDITS_BONUS, sku: "switch_credit", displayName: "AI credits · switch credit", tagline: "Granted automatically for running 5 or more production services in a month. Expires after 12 months." },
  { ...AI_CREDITS_BONUS, sku: "referral_credit", displayName: "AI credits · referral", tagline: "Granted for inviting another workspace, or for joining through an invite. Expires after 12 months." },
  { ...AI_CREDITS_BONUS, sku: "evaluation_credit", displayName: "AI credits · company evaluation", tagline: "Free AI credit for a company evaluation, started by an owner or admin. Expires after 60 days." },
  { ...AI_CREDITS_BONUS, sku: "invoice_credit", displayName: "AI credits · invoice", tagline: "AI credit billed on a net-30 invoice. Never expires; removed if the invoice is voided." },
  { ...AI_CREDITS_BONUS, sku: "invoice_prepay_credit", displayName: "AI credits · paid invoice", tagline: "AI credit bought by invoice, added when the invoice was paid. Never expires." },
  SEAT_ADDON,
  CONNECTOR_ADDON,
  AUDITOR_ROOM_ADDON,
  SEALED_ARCHIVE_ADDON,
  ...MANAGED_SERVER_ADDONS,
];

export function findAddOn(sku: string): AddOnPackageDef | null {
  return ADD_ON_CATALOG.find((a) => a.sku === sku) ?? null;
}

/**
 * AI is the only paid part (user decision 2026-11-08). Seat and connector
 * add-ons stay in ADD_ON_CATALOG only so historical purchases remain
 * readable (findAddOn, applyAddOnsToEntitlements); they are never offered or
 * sold again.
 */
/** Ledger rows granted by V19 or billed by invoice: readable, never sold. */
const GRANT_ONLY_SKUS: ReadonlySet<string> = new Set([BONUS_CREDIT_SKU, "switch_credit", "referral_credit", "evaluation_credit", "invoice_credit", "invoice_prepay_credit"]);

export function isOfferedAddOn(addOn: AddOnPackageDef): boolean {
  return addOn.category === "ai_credits" && !GRANT_ONLY_SKUS.has(addOn.sku);
}

/** Add-ons the given plan can purchase today: AI credit packs only. */
export function findAddOnsForPlan(plan: PricingPlan): ReadonlyArray<AddOnPackageDef> {
  const offered = ADD_ON_CATALOG.filter(isOfferedAddOn);
  if (plan.tier === "enterprise") return offered;
  return offered.filter((a) => a.allowedTiers.includes(plan.tier));
}
