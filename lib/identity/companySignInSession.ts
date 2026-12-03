import "server-only";
import { prisma } from "@/lib/db";
import { COMPANY_SIGN_IN_PROVIDER, emailDomain } from "./ssoEnforcement";

/**
 * Required company sign-in also applies to sessions that already exist. A browser or desktop
 * session that was not signed in through the company's identity provider stops working in a
 * workspace that requires company sign-in for the person's email domain; the person signs in
 * again with company sign-in. Owners are exempt, as at sign-in, so a broken IdP can't lock the
 * workspace out. Sessions from before this check carry no method and count as not company sign-in.
 */
export function needsCompanySignIn(input: { signInMethod: unknown; role: string | null | undefined; enforcing: boolean }): boolean {
  return input.enforcing && input.signInMethod !== COMPANY_SIGN_IN_PROVIDER && input.role !== "owner";
}

/** True when `organizationId` requires company sign-in for this email's domain. An unreadable setting doesn't lock people out. */
export async function workspaceRequiresCompanySignIn(organizationId: string, email: string): Promise<boolean> {
  const domain = emailDomain(email);
  if (!domain) return false;
  try {
    const row = await prisma.tenantIdentityProvider.findFirst({
      where: { organizationId, status: "active", enforceSso: true, revokedAt: null, verifiedDomains: { has: domain } },
      select: { id: true },
    });
    return !!row;
  } catch {
    return false;
  }
}

/** For one session in one workspace: must the person sign in again with company sign-in? */
export async function sessionNeedsCompanySignIn(session: unknown, input: { organizationId: string; email: string; role: string | null | undefined }): Promise<boolean> {
  if (input.role === "owner") return false;
  const signInMethod = (session as { signInMethod?: unknown } | null)?.signInMethod;
  if (signInMethod === COMPANY_SIGN_IN_PROVIDER) return false;
  return needsCompanySignIn({ signInMethod, role: input.role, enforcing: await workspaceRequiresCompanySignIn(input.organizationId, input.email) });
}
