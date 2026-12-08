/** Hosting alert and log drain destination context and envelope test, kept apart so the customer-key mover can use them without a cycle. */
export type HostingDestinationColumn = "alerts" | "logDrain";
export const HOSTING_DESTINATION_KEYS: Record<HostingDestinationColumn, readonly string[]> = {
  alerts: ["slackUrl", "webhookUrl", "webhookSecret"],
  logDrain: ["url", "secret"],
};

/** Bound to the workspace, the app and the exact setting, so a copied value never opens as another app's or another setting's. */
export function hostingDestinationContext(organizationId: string, appId: string, column: HostingDestinationColumn, key: string): string {
  return `hosting_destination:${organizationId}:${appId}:${column}.${key}`;
}

/** True for values written by `sealHostingDestination` (scoped or customer-key envelopes); older ones are `enc:v1:` field-key values. */
export function isSealedHostingDestination(value: string): boolean {
  return /^v[234]\./.test(value);
}
