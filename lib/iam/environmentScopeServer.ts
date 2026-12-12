import "server-only";
import { prisma } from "@/lib/db";
import { customRoleApplies } from "@/lib/desktop/customRoleCapabilities";
import { scopeRefusal, type MemberEnvironmentScope } from "@/lib/iam/environmentScope";

export interface EnvironmentScopeRepo {
  orgMembership: { findUnique(args: { where: { userId_organizationId: { userId: string; organizationId: string } }; select: { role: true; customRoleId: true } }): PromiseLike<{ role: string; customRoleId: string | null } | null> };
  workspaceCustomRoleScope: { findUnique(args: { where: { roleId: string }; select: { organizationId: true; environmentIds: true } }): PromiseLike<{ organizationId: string; environmentIds: string[] } | null> };
}

/**
 * Which environments a member's custom role covers. No custom role, an owner or admin, no scope row or
 * an empty list: every environment. A missing table (the migration not applied yet) is no scope.
 * Any other read failure is "unavailable", which refuses: never treated as every environment.
 */
export function createEnvironmentScopeReader(repo: EnvironmentScopeRepo) {
  return async (organizationId: string, userId: string): Promise<MemberEnvironmentScope> => {
    try {
      const membership = await repo.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, customRoleId: true } });
      if (!membership?.customRoleId || !customRoleApplies(membership.role)) return { environmentIds: null };
      const scope = await repo.workspaceCustomRoleScope.findUnique({ where: { roleId: membership.customRoleId }, select: { organizationId: true, environmentIds: true } });
      if (!scope || scope.organizationId !== organizationId || scope.environmentIds.length === 0) return { environmentIds: null };
      return { environmentIds: scope.environmentIds };
    } catch (e) {
      if ((e as { code?: string })?.code === "P2021") return { environmentIds: null };
      return "unavailable";
    }
  };
}

export const readMemberEnvironmentScope = createEnvironmentScopeReader(prisma as unknown as EnvironmentScopeRepo);

/** The refusal for this person acting on this environment, or null when their role covers it. */
export async function environmentScopeRefusal(organizationId: string, userId: string, environmentId: string) {
  return scopeRefusal(await readMemberEnvironmentScope(organizationId, userId), environmentId);
}
