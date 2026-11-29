import "server-only";

import Stripe from "stripe";
import { prisma } from "@/lib/db";
import { configuredPublicBillingIdentity, PUBLIC_STRIPE_API_VERSION } from "./publicBillingConfig";
import { isolatedRuntimeRequested } from "./isolatedApplication/runtime";
import { makeAutomaticTopUpSetupProvider } from "./automaticAICreditTopUpSetupProvider";
import { makeAutomaticTopUpSetupService } from "./automaticAICreditTopUpSetupService";
import { makeAutomaticTopUpTestRecovery } from "./automaticAICreditTopUpDispatchService";
import { automaticTopUpModeAllowed } from "./automaticTopUpMode";

/**
 * Setup runtime: test mode when AXIOM_AUTO_TOP_UP_SETUP_TEST_ENABLED=true with a test key; live
 * mode only with the owner's AXIOM_LIVE_AUTO_TOPUP_APPROVED=true and a live key. The key's mode
 * must match the configured identity; there is no fallback between modes.
 */
export function automaticTopUpSetupRuntime() {
  if (isolatedRuntimeRequested()) return null;
  const identity = configuredPublicBillingIdentity();
  if (identity.livemode ? !automaticTopUpModeAllowed(true) : process.env.AXIOM_AUTO_TOP_UP_SETUP_TEST_ENABLED !== "true") return null;
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  const providerConfigured = (identity.livemode ? /^(sk|rk)_live_[A-Za-z0-9_]+$/ : /^(sk|rk)_test_[A-Za-z0-9_]+$/).test(key);
  function testClient() {
    if (!providerConfigured) throw new Error("automatic_top_up_key_unavailable");
    return new Stripe(key, {
      apiVersion: PUBLIC_STRIPE_API_VERSION as Stripe.LatestApiVersion, maxNetworkRetries: 0, timeout: 10_000,
    });
  }
  return {
    identity,
    providerConfigured,
    service() {
      return makeAutomaticTopUpSetupService(prisma, makeAutomaticTopUpSetupProvider(testClient(), identity));
    },
    recovery: () => makeAutomaticTopUpTestRecovery(prisma, testClient(), identity),
  };
}
