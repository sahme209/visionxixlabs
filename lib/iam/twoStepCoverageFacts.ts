/**
 * Reads what lib/iam/twoStepCoverage.ts compares: the workspace's accepted members, whether each
 * account has a password and two-step sign-in, whether the workspace requires it, and the members'
 * sign-ins over the last 30 days (lib/iam/companySignInFacts.ts). null = the members, accounts or
 * policy couldn't be read, so nothing is shown and the policy route asks for confirmation.
 */
import { prisma } from "@/lib/db";
import { readMemberSignIns } from "@/lib/iam/companySignInFacts";
import { twoStepCoverage, type TsMember, type TwoStepScene } from "@/lib/iam/twoStepCoverage";

async function readMembers(orgId: string): Promise<TsMember[] | null> {
  try {
    const rows = await prisma.orgMembership.findMany({ where: { organizationId: orgId, acceptedAt: { not: null } }, select: { id: true, userId: true, role: true }, take: 5000 });
    if (rows.length >= 5000) return null;
    const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, email: true, passwordHash: true, mfaEnabledAt: true, mfaTotpSecret: true } });
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.flatMap((r) => {
      const u = byId.get(r.userId);
      if (!u) return [];
      // Two-step counts only when sign-in actually asks for it (lib/auth/mfaSignIn.ts needs both).
      return [{ id: r.id, email: u.email, role: r.role, hasPassword: Boolean(u.passwordHash), twoStepOn: Boolean(u.mfaEnabledAt && u.mfaTotpSecret) }];
    });
  } catch {
    return null;
  }
}

/** undefined = the policy couldn't be read (a missing row is null: nothing required). */
async function readRequireMfa(orgId: string): Promise<{ requireMfa: boolean } | null | undefined> {
  try {
    return await prisma.workspaceSessionPolicy.findUnique({ where: { organizationId: orgId }, select: { requireMfa: true } });
  } catch {
    return undefined;
  }
}

/** Never throws: the Settings page renders without this panel when anything can't be read. */
export async function readTwoStepCoverage(orgId: string, now: Date): Promise<TwoStepScene | null> {
  try {
    const [members, policy] = await Promise.all([readMembers(orgId), readRequireMfa(orgId)]);
    if (members === null || policy === undefined) return null;
    const signIns = await readMemberSignIns(members.map((m) => m.email), now);
    return twoStepCoverage({ required: policy?.requireMfa === true, members, signIns });
  } catch {
    return null;
  }
}

/**
 * Who requiring two-step sign-in would stop right now (signed in with only a password in the last 30
 * days). null = members or sign-ins couldn't be read, so nobody can say.
 */
export async function readTwoStepPreview(orgId: string, now: Date): Promise<{ email: string; signIns: number }[] | null> {
  try {
    const members = await readMembers(orgId);
    if (members === null) return null;
    const signIns = await readMemberSignIns(members.map((m) => m.email), now);
    const scene = twoStepCoverage({ required: false, members, signIns });
    return scene.wouldBeStopped === null ? null : scene.wouldBeStopped.map((w) => ({ email: w.email, signIns: w.signIns }));
  } catch {
    return null;
  }
}
