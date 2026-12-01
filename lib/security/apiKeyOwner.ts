import "server-only";

import { prisma } from "@/lib/db";

export type KeyOwner = { userId: string; role: string };

/**
 * The accountable person behind an API key: the key's creator (stored as their email), who must still be
 * an accepted member of the key's workspace. Approvals, audit and two-person rules use this user id, so a
 * key owner can never approve what their own key submitted. Null when the creator left, was never a user,
 * or the key isn't in this workspace; undefined when storage can't be read.
 */
export async function resolveApiKeyOwner(organizationId: string, apiKeyId: string): Promise<KeyOwner | null | undefined> {
  try {
    const key = await prisma.apiKey.findFirst({ where: { id: apiKeyId, organizationId, revokedAt: null }, select: { createdBy: true } });
    const email = key?.createdBy?.trim().toLowerCase();
    if (!email || !email.includes("@")) return null;
    const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
    if (!user) return null;
    const membership = await prisma.orgMembership.findFirst({ where: { organizationId, userId: user.id, acceptedAt: { not: null } }, select: { userId: true, role: true } });
    return membership ? { userId: membership.userId, role: membership.role } : null;
  } catch {
    return undefined;
  }
}
