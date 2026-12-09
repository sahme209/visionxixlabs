/**
 * What the status email pages say when an action doesn't go through. Pure, no I/O; read by the
 * client buttons and the settings page.
 *
 * The rule: a failure that isn't the link's fault never says the link expired, and always says
 * what is still true. A failed unsubscribe must never read as done or as "subscribe again":
 * the person is still subscribed and needs to try once more.
 */

export type SubscriptionAction = "confirm" | "unsubscribe" | "preferences";
/** `network` = no answer at all; any other server error counts as `unavailable`. */
export type SubscriptionError = "invalid" | "unavailable" | "rate_limited" | "network";

const STILL_TRUE: Record<SubscriptionAction, string> = {
  confirm: "Nothing changed: you aren't subscribed yet.",
  unsubscribe: "Nothing changed: you are still subscribed.",
  preferences: "Nothing changed: your emails keep coming as before.",
};

const INVALID: Record<SubscriptionAction, string> = {
  confirm: "This confirmation link has expired or isn't complete. Subscribe again from the status page to get a new one.",
  unsubscribe: "This link isn't complete; it may have been cut short when copied. The unsubscribe link in any V19 status email works, including your newest one.",
  preferences: "This address isn't subscribed any more, or the link isn't complete. Subscribe again from the status page.",
};

/** Reads the error code from the route's JSON answer; anything unexpected is `unavailable`. */
export function subscriptionError(answer: unknown): SubscriptionError {
  if (answer === null || typeof answer !== "object") return "network";
  const e = (answer as { error?: unknown }).error;
  return e === "invalid" || e === "rate_limited" ? e : "unavailable";
}

export function subscriptionErrorText(action: SubscriptionAction, error: SubscriptionError): string {
  if (error === "invalid") return INVALID[action];
  const why = error === "rate_limited" ? "There have been too many tries from this network." : error === "network" ? "V19 couldn't be reached." : "V19 couldn't do that right now.";
  return `${why} ${STILL_TRUE[action]} Try again in a minute.`;
}

/** The settings page when the subscription couldn't be read (never "missing or expired"). */
export const PREFERENCES_UNREAD = "Your email settings couldn't be read right now. Nothing changed: your emails keep coming as before. Open this link again in a minute.";
