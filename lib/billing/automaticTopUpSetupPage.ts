import { automaticTopUpModeAllowed } from "./automaticTopUpMode";

export const automaticTopUpSetupPath = "/control/usage-billing/automatic-top-up";

/**
 * The Stripe publishable key for the automatic top-up setup page, or null when setup is closed.
 * Test mode: AXIOM_AUTO_TOP_UP_SETUP_TEST_ENABLED=true with a pk_test_ key. Live mode: the owner's
 * AXIOM_LIVE_AUTO_TOPUP_APPROVED=true, approved live billing and a pk_live_ key
 * (NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY).
 */
export function automaticTopUpSetupPublishableKey(): string | null {
  const mode = process.env.AXIOM_STRIPE_MODE;
  if (mode === "test") {
    if (process.env.AXIOM_AUTO_TOP_UP_SETUP_TEST_ENABLED !== "true") return null;
    const key = process.env.AXIOM_STRIPE_TEST_PUBLISHABLE_KEY?.trim() ?? "";
    return /^pk_test_[A-Za-z0-9_]+$/.test(key) ? key : null;
  }
  if (mode === "live" && process.env.AXIOM_LIVE_BILLING_APPROVED === "true" && automaticTopUpModeAllowed(true)) {
    const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() ?? "";
    return /^pk_live_[A-Za-z0-9_]+$/.test(key) ? key : null;
  }
  return null;
}
