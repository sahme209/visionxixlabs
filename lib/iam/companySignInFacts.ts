/**
 * Reads what lib/iam/companySignIn.ts compares: the workspace's active identity providers and the
 * members' sign-ins over the last 30 days. Sign-in records are written per person (the `auth.signin`
 * audit row, keyed `user:<email>`), so they're read by the members' emails, never by workspace.
 * Providers null = couldn't read (nothing is shown); sign-ins null = couldn't read (the scene says it
 * can't tell who would be stopped).
 */
import { prisma } from "@/lib/db";
import { companySignIn, foldSignIns, SIGN_IN_WINDOW_DAYS, type CsProvider, type CsSignIns } from "@/lib/iam/companySignIn";

export async function readCompanySignInProviders(orgId: string): Promise<CsProvider[] | null> {
  try {
    const rows = await prisma.tenantIdentityProvider.findMany({
      where: { organizationId: orgId, status: "active", revokedAt: null },
      select: { verifiedDomains: true, enforceSso: true },
    });
    return rows.map((r) => ({ verifiedDomains: r.verifiedDomains, enforceSso: r.enforceSso }));
  } catch {
    return null;
  }
}

const CAP = 20_000;

export async function readMemberSignIns(emails: string[], now: Date): Promise<Map<string, CsSignIns> | null> {
  const refs = [...new Set(emails.map((e) => `user:${e.trim().toLowerCase()}`))];
  if (refs.length === 0) return new Map();
  if (refs.length > 2000) return null;
  try {
    const rows = await prisma.secureAuditRecord.findMany({
      where: { action: "auth.signin", outcome: "success", entityRef: { in: refs }, createdAt: { gte: new Date(now.getTime() - SIGN_IN_WINDOW_DAYS * 86_400_000) } },
      select: { entityRef: true, detail: true, createdAt: true },
      take: CAP,
    });
    // A capped read could leave out someone's only non-company sign-in, so it's treated as unread.
    return rows.length >= CAP ? null : foldSignIns(rows);
  } catch {
    return null;
  }
}

export interface EnforcementPreview {
  /** On these domains, signed in another way in the last 30 days. null = sign-ins couldn't be read. */
  wouldBeStopped: { email: string; methods: string[] }[] | null;
  /** On these domains, no sign-in in the last 30 days. */
  notSeen: string[];
}

/**
 * What requiring company sign-in for these domains would do to this workspace's members right now.
 * null when the members can't be read. Owners are left out: they're always exempt.
 */
export async function readEnforcementPreview(orgId: string, verifiedDomains: string[], now: Date): Promise<EnforcementPreview | null> {
  let members: { id: string; email: string; role: string }[];
  try {
    const rows = await prisma.orgMembership.findMany({ where: { organizationId: orgId, acceptedAt: { not: null } }, select: { id: true, userId: true, role: true }, take: 5000 });
    const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, email: true } });
    const emailById = new Map(users.map((u) => [u.id, u.email]));
    members = rows.flatMap((r) => { const email = emailById.get(r.userId); return email ? [{ id: r.id, email, role: r.role }] : []; });
  } catch {
    return null;
  }
  const signIns = await readMemberSignIns(members.map((m) => m.email), now);
  const scene = companySignIn({ providers: [{ verifiedDomains, enforceSso: false }], members, signIns });
  return {
    wouldBeStopped: scene.wouldBeStopped === null ? null : scene.wouldBeStopped.map((w) => ({ email: w.email, methods: w.methods })),
    notSeen: scene.findings.filter((f) => f.kind === "not_seen").map((f) => f.email),
  };
}
