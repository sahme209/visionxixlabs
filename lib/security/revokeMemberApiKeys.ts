/**
 * API keys record who made them (createdBy is that person's email). When the person leaves the
 * workspace (removed, or cut off by the identity provider), every key they made stops working, so
 * a removed admin can't keep reading or changing the workspace through a key.
 */
export interface RevokeKeysDb {
  apiKey: { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };
}

export async function revokeApiKeysMadeBy(db: RevokeKeysDb, input: { organizationId: string; email: string; reason: string; now?: Date }): Promise<number> {
  const email = input.email.trim();
  if (!email.includes("@")) return 0;
  const r = await db.apiKey.updateMany({
    where: { organizationId: input.organizationId, revokedAt: null, createdBy: { equals: email, mode: "insensitive" } },
    data: { revokedAt: input.now ?? new Date(), revokedReason: input.reason.slice(0, 300) },
  });
  return r.count;
}

/** Keys made by a person are only good while that person is still an accepted member. */
export function keyMakerIsPerson(createdBy: string | null | undefined): createdBy is string {
  return typeof createdBy === "string" && createdBy.includes("@");
}
