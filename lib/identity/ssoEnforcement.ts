/**
 * Company sign-in enforcement. When a workspace turns it on for an active identity provider, a
 * person whose email is on one of that provider's verified domains must sign in through the
 * company IdP (the "sso-ticket" path). Every other sign-in method is refused for them, so a member
 * can't skip the IdP's MFA or offboarding with a password or a personal Google account.
 *
 * Workspace owners are exempt: if the IdP breaks, an owner can still get in and fix it.
 */
export const COMPANY_SIGN_IN_PROVIDER = "sso-ticket";

export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return null;
  return email.slice(at + 1).trim().toLowerCase();
}

export interface EnforcingProvider { organizationId: string; verifiedDomains: string[] }

export interface SsoEnforcementRepo {
  tenantIdentityProvider: {
    findMany(args: { where: { status: string; enforceSso: boolean; revokedAt: null; verifiedDomains: { has: string } }; select: { organizationId: true; verifiedDomains: true }; take: number }): Promise<EnforcingProvider[]>;
  };
  orgMembership: {
    findFirst(args: { where: { userId: string; organizationId: { in: string[] }; role: string; acceptedAt: { not: null } }; select: { id: true } }): Promise<{ id: string } | null>;
  };
  user: { findUnique(args: { where: { email: string }; select: { id: true } }): Promise<{ id: string } | null> };
}

/**
 * Returns the workspaces that require company sign-in for this email (empty when none), or null
 * when the person is exempt because they own one of them.
 */
export async function companySignInRequired(db: SsoEnforcementRepo, email: string): Promise<{ organizationIds: string[] } | null> {
  const domain = emailDomain(email);
  if (!domain) return null;
  const providers = await db.tenantIdentityProvider.findMany({
    where: { status: "active", enforceSso: true, revokedAt: null, verifiedDomains: { has: domain } },
    select: { organizationId: true, verifiedDomains: true }, take: 20,
  });
  const organizationIds = [...new Set(providers.filter((p) => p.verifiedDomains.map((d) => d.toLowerCase()).includes(domain)).map((p) => p.organizationId))];
  if (organizationIds.length === 0) return null;
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true } });
  if (user) {
    const owner = await db.orgMembership.findFirst({ where: { userId: user.id, organizationId: { in: organizationIds }, role: "owner", acceptedAt: { not: null } }, select: { id: true } });
    if (owner) return null;
  }
  return { organizationIds };
}

/** Where a refused sign-in goes: the sign-in page with the company sign-in message, as an absolute URL. */
export function companySignInRequiredUrl(): string {
  let base = "https://visionxixlabs.com";
  try { if (process.env.NEXTAUTH_URL) base = new URL(process.env.NEXTAUTH_URL).origin; } catch { /* keep default */ }
  return `${base}/auth/signin?error=CompanySignInRequired`;
}
