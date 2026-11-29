/**
 * Pay by invoice: AI admission pauses while a workspace has an open invoice past its due
 * date, or one Stripe marked uncollectible. Deployments never read this.
 */
export async function hasOverdueCreditInvoice(
  tx: { $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T> },
  organizationId: string,
  now: Date,
): Promise<boolean> {
  const rows = await tx.$queryRawUnsafe<Array<{ overdue: boolean }>>(
    `SELECT EXISTS (SELECT 1 FROM "CreditInvoice" WHERE "organizationId"=$1
       AND ((status='open' AND "dueAt" < $2::timestamptz AT TIME ZONE 'UTC') OR status='uncollectible')) AS overdue`,
    organizationId, now.toISOString(),
  );
  return rows[0]?.overdue === true;
}
