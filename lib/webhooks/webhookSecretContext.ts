/** Webhook signing secret context and envelope test, kept apart so the customer-key mover can use them without a cycle. */
export function webhookSecretContext(organizationId: string): string {
  return `webhook_signing_secret:${organizationId}`;
}

/** True for secrets written by `sealWebhookSecret` (scoped or customer-key envelopes). */
export function isSealedWebhookSecret(value: string): boolean {
  return /^v[234]\./.test(value);
}
