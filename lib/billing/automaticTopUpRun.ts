import "server-only";
import Stripe from "stripe";
import { prisma } from "@/lib/db";
import { configuredPublicBillingIdentity, publicBillingPolicyEnabled, PUBLIC_STRIPE_API_VERSION } from "./publicBillingConfig";
import { isolatedRuntimeRequested } from "./isolatedApplication/runtime";
import { prepareAutomaticAICreditTopUp } from "./automaticAICreditTopUpPreparation";
import { makeAutomaticTopUpTestDispatcher } from "./automaticAICreditTopUpDispatchService";
import { automaticTopUpModeAllowed } from "./automaticTopUpMode";
import type { PublicSqlRepository } from "./publicBillingStore";

export interface AutomaticTopUpRunResult { considered: number; dispatched: number; outcomes: Record<string, number> }

/**
 * Every few minutes: for each workspace with automatic top-up switched on, prepares a top-up when
 * the balance is at or below its trigger (within its monthly maximum, one pending payment at a time)
 * and sends the off-session payment. Credits land only from the signed Stripe notification. Runs in
 * test mode, or in live mode only with the owner's AXIOM_LIVE_AUTO_TOPUP_APPROVED=true and a live key.
 */
export async function runAutomaticTopUps(): Promise<AutomaticTopUpRunResult> {
  const result: AutomaticTopUpRunResult = { considered: 0, dispatched: 0, outcomes: {} };
  if (!publicBillingPolicyEnabled() || isolatedRuntimeRequested()) return result;
  const identity = configuredPublicBillingIdentity();
  if (!automaticTopUpModeAllowed(identity.livemode)) return result;
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!(identity.livemode ? /^(sk|rk)_live_[A-Za-z0-9_]+$/ : /^(sk|rk)_test_[A-Za-z0-9_]+$/).test(key)) return result;
  const client = new Stripe(key, { apiVersion: PUBLIC_STRIPE_API_VERSION as Stripe.LatestApiVersion, maxNetworkRetries: 0, timeout: 10_000 });
  const repo = prisma as unknown as PublicSqlRepository;
  const dispatch = makeAutomaticTopUpTestDispatcher(repo, client, identity);
  const consents = await prisma.automaticAICreditTopUpConsent.findMany({ where: { enabled: true, accountId: identity.accountId, livemode: identity.livemode }, select: { organizationId: true }, take: 500 });
  const count = (k: string) => { result.outcomes[k] = (result.outcomes[k] ?? 0) + 1; };
  for (const { organizationId } of consents) {
    result.considered++;
    const prepared = await prepareAutomaticAICreditTopUp(repo, organizationId, identity);
    if (prepared.kind !== "prepared") { count(prepared.kind); continue; }
    const sent = await dispatch({ organizationId, intentId: prepared.intentId });
    count(sent.kind);
    if (sent.kind !== "inactive" && sent.kind !== "unavailable") result.dispatched++;
  }
  return result;
}
