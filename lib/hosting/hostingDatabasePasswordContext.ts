/** Hosting database password context and envelope test, kept apart so the customer-key mover can use them without a cycle. */
export function hostingDatabasePasswordContext(organizationId: string, slug: string): string {
  return `hosting_database_password:${organizationId}:${slug}`;
}

/** True for passwords written by `sealHostingDatabasePassword` (scoped or customer-key envelopes); older ones are `enc:v1:` field-key values. */
export function isSealedHostingDatabasePassword(value: string): boolean {
  return /^v[234]\./.test(value);
}
