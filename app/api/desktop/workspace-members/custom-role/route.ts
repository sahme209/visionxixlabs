/**
 * POST /api/desktop/workspace-members/custom-role { userId, customRoleId | null }
 *
 * Gives a member one of the workspace's custom roles, or clears it, with the same rules as the
 * cockpit's Custom roles → Assign to members (POST /api/control/roles/assign): owners and admins only;
 * custom roles narrow operator, security reviewer, finance viewer and read-only members, never owners
 * or admins.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const ASSIGNABLE = new Set(["operator", "security_reviewer", "finance_viewer", "read_only"]);

export async function POST(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "POST /api/desktop/workspace-members/custom-role",
    allowApiKey: false,
    requiredCapability: "members:manage",
  });
  if (!principal) return fail("desktop_session_required", 401);
  const body = await request.json().catch(() => null) as { userId?: unknown; customRoleId?: unknown } | null;
  const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
  const customRoleId = body?.customRoleId === null ? null : typeof body?.customRoleId === "string" ? body.customRoleId.trim() : undefined;
  if (!userId || userId.length > 64 || customRoleId === undefined || (customRoleId !== null && (!customRoleId || customRoleId.length > 64))) return fail("invalid_payload", 400);
  if (userId === principal.userId) return fail("cannot_change_own_role", 409);
  const organizationId = principal.organizationId;
  try {
    const target = await prisma.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, acceptedAt: true } });
    if (!target?.acceptedAt) return fail("member_not_found", 404);
    if (customRoleId && !ASSIGNABLE.has(target.role)) return fail("role_not_assignable_to_owner_or_admin", 409);
    if (customRoleId && !(await prisma.workspaceCustomRole.findFirst({ where: { id: customRoleId, organizationId }, select: { id: true } }))) return fail("role_not_found", 404);
    await prisma.orgMembership.update({ where: { userId_organizationId: { userId, organizationId } }, data: { customRoleId } });
  } catch { return fail("roles_unavailable", 503); }
  try { await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: principal.userId as UserId, action: "governance.update", outcome: "success", entityRef: `org_membership:${userId}`, correlationId: randomUUID() as CorrelationId, detail: { kind: "custom_role.assign", customRoleId, source: "desktop" } }); } catch { /* best-effort, as on the web */ }
  return NextResponse.json({ ok: true, data: { userId, customRoleId } }, { headers: noStore });
}
