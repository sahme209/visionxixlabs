/**
 * What the status email pages say when an action doesn't go through. Pure, no I/O; read by the
 * client buttons and the settings page.
 *
 * The rule: a failure that isn't the link's fault never says the link expired, and always says
 * what is still true. A failed unsubscribe must never read as done or as "subscribe again":
 * the person is still subscribed and needs to try once more. And when V19 couldn't be reached at
 * all, it can't know whether the request went through, so it never says "nothing changed" then;
 * every one of these actions is safe to repeat.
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
  if (error === "network") return `V19 couldn't be reached, so it can't tell whether this went through. Try again in a minute; doing it twice is safe.`;
  const why = error === "rate_limited" ? "There have been too many tries from this network." : "V19 couldn't do that right now.";
  return `${why} ${STILL_TRUE[action]} Try again in a minute.`;
}

/** The status page's "Email me about incidents" form. `network` = no readable answer at all. */
export type SubscribeError = "invalid_email" | "rate_limited" | "unavailable" | "network";

/** Reads the error code from POST /api/status/subscribe; anything unexpected is `unavailable`. */
export function subscribeError(answer: unknown): SubscribeError {
  if (answer === null || typeof answer !== "object") return "network";
  const e = (answer as { error?: unknown }).error;
  return e === "invalid_email" || e === "rate_limited" ? e : "unavailable";
}

/**
 * Never "couldn't send" when the email may have gone out: with no answer V19 can't know, so it
 * says to look in the inbox first. Nothing is ever sent to the address except the confirm link.
 */
export function subscribeErrorText(error: SubscribeError): string {
  switch (error) {
    case "invalid_email": return "That doesn't look like an email address.";
    case "rate_limited": return "There have been too many tries from this network, so no email was sent. Try again in a minute.";
    case "unavailable": return "V19 couldn't send the confirm email right now. You aren't subscribed until you open a confirm link. Try again in a minute, or follow the incident feed meanwhile.";
    case "network": return "V19 couldn't be reached, so it can't tell whether the confirm email went out. Look in your inbox in a few minutes; if nothing has arrived, try again.";
  }
}

/** The settings page when the subscription couldn't be read (never "missing or expired"). */
export const PREFERENCES_UNREAD = "Your email settings couldn't be read right now. Nothing changed: your emails keep coming as before. Open this link again in a minute.";
