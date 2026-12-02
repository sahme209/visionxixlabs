/**
 * Referral program (decided 2026-12-02 under the owner's standing "take the recommended option"
 * rule). Pure rules and constants.
 *
 * A workspace shares its link (visionxixlabs.com/r/<code>). A visitor who accepts the invite and
 * then creates an account is linked to the inviting workspace. When the new workspace's first
 * paid AI credit (at least $40 in total) has been kept for 30 days without a refund, both
 * workspaces get $25 of AI credit, valid 12 months. An inviting workspace can earn at most 10
 * rewards. No reward when both owners share a company email domain, or for the same workspace.
 */
export const REFERRAL = {
  rewardCents: 2_500,
  minPaidCents: 4_000,
  holdDays: 30,
  maxRewardsPerReferrer: 10,
  validityMonths: 12,
  sku: "referral_credit",
  grantedBy: "system:referral",
  cookie: "v19_referral",
  cookieMaxAgeSeconds: 30 * 24 * 60 * 60,
  codeAuditAction: "referral.code",
  acceptedAuditAction: "referral.accepted",
  /** An account counts as joining through the invite only if created this recently. */
  newAccountWindowMs: 10 * 60 * 1000,
} as const;

export const referralUsd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/** The program terms, shown on the invite page and next to a workspace's invite link. */
export const REFERRAL_TERMS: readonly string[] = [
  `Accept the invite on this device, then create your V19 account within ${REFERRAL.cookieMaxAgeSeconds / 86_400} days.`,
  `When the new workspace has bought at least ${referralUsd(REFERRAL.minPaidCents)} of AI credit and kept it for ${REFERRAL.holdDays} days without a refund, both workspaces get ${referralUsd(REFERRAL.rewardCents)} of AI credit.`,
  `Reward credit is valid for ${REFERRAL.validityMonths} months and is spent before paid credit. It cannot be refunded or exchanged for money.`,
  `No reward when both workspace owners use the same company email domain. A workspace can earn at most ${REFERRAL.maxRewardsPerReferrer} rewards for inviting others.`,
];

/** 31 characters without 0/o, 1/l/i, so a code read aloud or retyped stays unambiguous. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE = /^[abcdefghjkmnpqrstuvwxyz23456789]{8}$/;

export function isReferralCode(value: string | null | undefined): value is string {
  return typeof value === "string" && CODE.test(value);
}

/** An 8-character code from the given random bytes (needs at least 8). */
export function referralCodeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 8) throw new Error("referral_code_entropy");
  let out = "";
  for (let i = 0; i < 8; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

export interface QualifyingPayment {
  sku: string;
  pricePaidCents: number;
  refundedAmountCents: number;
  status: string;
  appliedAt: Date | null;
}

/** Paid, unrefunded money the new workspace has kept for at least the hold period. */
export function settledPaidCents(payments: readonly QualifyingPayment[], now: Date): number {
  const cutoff = now.getTime() - REFERRAL.holdDays * 86_400_000;
  return payments
    .filter((p) => p.pricePaidCents > 0 && p.status === "paid" && p.refundedAmountCents === 0 && p.appliedAt && p.appliedAt.getTime() <= cutoff)
    .reduce((sum, p) => sum + p.pricePaidCents, 0);
}

export type ReferralRewardDecision =
  | { grant: true; referred: boolean; referrer: boolean }
  | { grant: false; reason: "same_workspace" | "same_company" | "not_paid_yet" | "already_rewarded" };

export function decideReferralReward(input: {
  referredOrganizationId: string;
  referrerOrganizationId: string;
  sameCompanyDomain: boolean;
  settledPaidCents: number;
  referredAlreadyRewarded: boolean;
  referrerAlreadyRewardedForThis: boolean;
  referrerRewardCount: number;
}): ReferralRewardDecision {
  if (input.referredOrganizationId === input.referrerOrganizationId) return { grant: false, reason: "same_workspace" };
  if (input.sameCompanyDomain) return { grant: false, reason: "same_company" };
  if (input.settledPaidCents < REFERRAL.minPaidCents) return { grant: false, reason: "not_paid_yet" };
  const referred = !input.referredAlreadyRewarded;
  const referrer = !input.referrerAlreadyRewardedForThis && input.referrerRewardCount < REFERRAL.maxRewardsPerReferrer;
  if (!referred && !referrer) return { grant: false, reason: "already_rewarded" };
  return { grant: true, referred, referrer };
}
