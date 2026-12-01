/**
 * GET: the groups your identity provider pushed over SCIM and the role each is mapped to. Owners and admins read.
 * PUT { groupId, role | null }: map a group to a role, or unmap it. Owners only. Mapping applies the role
 * at once to members who already belong to the workspace (never the owner, never adding anyone).
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { applyGroupRoles, MAPPABLE_ROLES, type ScimGroupDb } from "@/lib/iam/scim/scimGroups";
import { newAuditId } from "@/lib/audit/secureAudit";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return fail("workspace_membership_required", 403);
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return fail("workspace_admin_required", 403);
  try {
    const groups = await prisma.scimGroup.findMany({ where: { organizationId: String(c.organizationId) }, orderBy: { displayName: "asc" }, take: 500, select: { id: true, displayName: true, memberIds: true, mappedRole: true, updatedAt: true } });
    return NextResponse.json({ ok: true, data: { groups: groups.map((g) => ({ id: g.id, displayName: g.displayName, memberCount: g.memberIds.length, mappedRole: g.mappedRole, updatedAt: g.updatedAt })), roles: MAPPABLE_ROLES, canEdit: c.roles.includes("owner") } }, { headers: noStore });
  } catch {
    return fail("scim_groups_unavailable", 503);
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  if (!c.roles.includes("owner")) return fail("workspace_owner_required", 403);
  const body = await request.json().catch(() => null) as { groupId?: unknown; role?: unknown } | null;
  const role = body?.role;
  if (!body || typeof body.groupId !== "string" || !(role === null || (typeof role === "string" && (MAPPABLE_ROLES as readonly string[]).includes(role)))) return fail("invalid_payload", 400);
  const organizationId = String(c.organizationId), userId = String(c.userId), groupId = body.groupId;
  const privilegeIncreaseAllowed = await workspaceUnenrolled(organizationId).catch(() => false);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const group = await tx.scimGroup.findFirst({ where: { id: groupId, organizationId } });
      if (!group) return null;
      await tx.scimGroup.update({ where: { id: group.id }, data: { mappedRole: role as string | null, mappedBy: userId } });
      await tx.secureAuditRecord.create({ data: { id: newAuditId(), organizationId, actorUserId: userId, actorKind: "user", action: "identity.scim_group_mapped", outcome: "success", entityRef: `scim_group:${group.id}`, correlationId: `scim_group_map_${Date.now()}`, source: "live", occurredAt: new Date(), detail: { displayName: group.displayName, before: group.mappedRole, after: role } } });
      const changes = await applyGroupRoles(tx as unknown as ScimGroupDb, { organizationId, apiKeyId: "", baseUrl: "" }, group.memberIds, { privilegeIncreaseAllowed });
      return { changes };
    });
    if (!result) return fail("scim_group_not_found", 404);
    return NextResponse.json({ ok: true, data: { mappedRole: role, rolesChanged: result.changes.length, privilegeIncreaseHeld: !privilegeIncreaseAllowed } }, { headers: noStore });
  } catch {
    return fail("scim_groups_unavailable", 503);
  }
}
