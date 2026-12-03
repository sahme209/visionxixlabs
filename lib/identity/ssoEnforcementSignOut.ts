import { emailDomain } from "./ssoEnforcement";

export const ENFORCEMENT_SIGN_OUT_REASON = "This workspace now requires company sign-in. Sign in again with your company account.";

export interface EnforcementSignOutDb {
  orgMembership: { findMany(args: { where: Record<string, unknown>; select: { userId: true } }): Promise<Array<{ userId: string }>> };
  user: { findMany(args: { where: Record<string, unknown>; select: { id: true; email: true } }): Promise<Array<{ id: string; email: string | null }>> };
  desktopSessionRecord: { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };
}

/**
 * When a workspace starts requiring company sign-in, signs out the desktop apps of members on its
 * verified domains (never owners), so nobody keeps working on a session that skipped the company's
 * identity provider. They pair again through company sign-in. Browser sessions are refused per
 * request instead (lib/identity/companySignInSession.ts). Returns how many desktop sessions ended.
 */
export async function signOutDesktopsForEnforcement(db: EnforcementSignOutDb, input: { organizationId: string; verifiedDomains: readonly string[]; now: Date }): Promise<number> {
  const domains = new Set(input.verifiedDomains.map((d) => d.toLowerCase()));
  if (!domains.size) return 0;
  const members = await db.orgMembership.findMany({ where: { organizationId: input.organizationId, role: { not: "owner" } }, select: { userId: true } });
  if (!members.length) return 0;
  const users = await db.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { id: true, email: true } });
  const affected = users.filter((u) => { const d = u.email ? emailDomain(u.email) : null; return !!d && domains.has(d); }).map((u) => u.id);
  if (!affected.length) return 0;
  const r = await db.desktopSessionRecord.updateMany({
    where: { organizationId: input.organizationId, userId: { in: affected }, revokedAt: null, expiresAt: { gt: input.now } },
    data: { revokedAt: input.now, revokeReason: ENFORCEMENT_SIGN_OUT_REASON },
  });
  return r.count;
}
