/** Audit stream token context and envelope test, kept apart so the customer-key mover can use them without a cycle. */
export function auditStreamTokenContext(organizationId: string, name: string): string {
  return `audit_stream_token:${organizationId}:${name}`;
}

/** True for values written by `sealAuditStreamToken` (scoped or customer-key envelopes). */
export function isSealedAuditStreamToken(value: string): boolean {
  return /^v[234]\./.test(value);
}
