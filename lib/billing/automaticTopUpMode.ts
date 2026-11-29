/**
 * Which Stripe mode automatic AI credit top-up may run in. Test mode is always allowed. Live mode
 * (real cards charged off-session) needs the owner's explicit switch AXIOM_LIVE_AUTO_TOPUP_APPROVED=true
 * on top of approved live billing (owner-approved 2026-11-29, with a required monthly maximum).
 * Every provider object must also match the configured mode exactly.
 */
export function automaticTopUpModeAllowed(livemode: boolean): boolean {
  return livemode === false || (livemode === true && process.env.AXIOM_LIVE_AUTO_TOPUP_APPROVED === "true");
}
