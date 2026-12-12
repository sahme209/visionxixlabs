import { NextResponse, type NextRequest } from "next/server";
import type { OrgRole } from "@/lib/prismaClient";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { isPrivilegeIncrease } from "@/lib/governance/intelligence/enrolledRefusalPolicy";
import { INVITE_LIFETIME_DAYS, pendingInvites } from "@/lib/members/pendingInvites";
import { latestActivity, memberActivity } from "@/lib/iam/memberActivity";
import { customRoleApplies } from "@/lib/desktop/customRoleCapabilities";
import { gateRoleChange } from "@/lib/iam/adminPromotionServer";

export const dynamic = "force-dynamic";

const ASSIGNABLE_ROLES = ["admin", "operator", "security_reviewer", "finance_viewer", "read_only"] as const;
type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export async function GET(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "GET /api/desktop/workspace-members",
    allowApiKey: false,
    requiredCapability: "workspace:read",
  });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const memberships = await prisma.orgMembership.findMany({
    where: { organizationId: principal.organizationId, acceptedAt: { not: null } },
    select: { userId: true, role: true, acceptedAt: true, updatedAt: true, customRoleId: true, lastActiveAt: true },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
  });
  const users = await prisma.user.findMany({
    where: { id: { in: memberships.map((membership) => membership.userId) } },
    select: { id: true, email: true, name: true },
  });
  const userById = new Map(users.map((user) => [user.id, user]));
  const organizationId = principal.organizationId;
  // Custom roles (the cockpit's Custom roles page): any member can see them; owners and admins assign them.
  const customRoles = await Promise.resolve().then(() => prisma.workspaceCustomRole.findMany({ where: { organizationId }, orderBy: { name: "asc" }, take: 25, select: { id: true, name: true, description: true } })).catch(() => null);
  // Invites make no membership row until accepted, so pending ones come from the invite audit records (as on the web).
  const canManage = principal.capabilities.includes("members:manage");
  const since = new Date(Date.now() - INVITE_LIFETIME_DAYS * 86_400_000);
  const invites = canManage ? await Promise.resolve().then(async () => pendingInvites(
    await prisma.secureAuditRecord.findMany({ where: { organizationId, action: "members.invite", outcome: "success", occurredAt: { gte: since } }, orderBy: { occurredAt: "desc" }, take: 200, select: { occurredAt: true, detail: true } }),
    users.map((user) => user.email).filter((email): email is string => Boolean(email)), new Date(),
    new Map((await prisma.auditEvent.findMany({ where: { organizationId, kind: { in: ["member.removed", "invite.revoked"] }, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, take: 200, select: { subjectId: true, createdAt: true } })).map((e) => [e.subjectId, e.createdAt])),
  )).catch(() => null) : [];

  // Last use (web visits and desktop check-ins), shown to owners and admins only, as on the web.
  const desktopSeen = canManage ? new Map((await Promise.resolve().then(() => prisma.desktopSessionRecord.groupBy({ by: ["userId"], where: { organizationId, userId: { in: memberships.map((m) => m.userId) } }, _max: { lastSeenAt: true } })).catch(() => [])).map((d) => [d.userId, d._max.lastSeenAt] as const)) : null;
  const now = new Date();

  return NextResponse.json({
    ok: true,
    data: {
      currentUserId: principal.userId,
      currentRole: principal.role,
      capabilities: principal.capabilities,
      members: memberships.map((membership) => ({
        userId: membership.userId,
        role: membership.role,
        email: userById.get(membership.userId)?.email ?? "Unknown member",
        displayName: userById.get(membership.userId)?.name ?? undefined,
        acceptedAt: membership.acceptedAt?.toISOString() ?? null,
        updatedAt: membership.updatedAt.toISOString(),
        customRoleId: membership.customRoleId ?? null,
        ...(desktopSeen ? (() => {
          const last = latestActivity(membership.lastActiveAt, desktopSeen.get(membership.userId));
          return { lastActiveAt: last?.toISOString() ?? null, activity: memberActivity({ lastActiveAt: last, acceptedAt: membership.acceptedAt }, now).state };
        })() : {}),
      })),
      customRoles: customRoles ?? [],
      customRolesAvailable: customRoles !== null,
      pendingInvites: invites === null ? null : invites.map((invite) => ({ email: invite.email, role: invite.role, sentAt: invite.sentAt.toISOString(), expiresAt: invite.expiresAt.toISOString() })),
    },
  });
}

export async function PATCH(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, {
    requiredScope: "release_gate:read",
    route: "PATCH /api/desktop/workspace-members",
    allowApiKey: false,
    requiredCapability: "members:manage",
  });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const body = await request.json().catch(() => null) as { userId?: unknown; role?: unknown } | null;
  const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
  const role = typeof body?.role === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(body.role)
    ? body.role as AssignableRole
    : null;
  if (!userId || !role) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  if (userId === principal.userId) {
    return NextResponse.json({ ok: false, error: "cannot_change_own_role" }, { status: 409 });
  }

  const existing = await prisma.orgMembership.findUnique({
    where: { userId_organizationId: { userId, organizationId: principal.organizationId } },
    select: { id: true, role: true, acceptedAt: true },
  });
  if (!existing?.acceptedAt) return NextResponse.json({ ok: false, error: "member_not_found" }, { status: 404 });
  if (existing.role === "owner") {
    return NextResponse.json({ ok: false, error: "owner_role_is_protected" }, { status: 409 });
  }

  // Governance M01: while enrolled, promotions wait for reviewed admission; demotions still work.
  if (isPrivilegeIncrease(existing.role, role) && !await workspaceUnenrolled(principal.organizationId)) {
    return NextResponse.json({ ok: false, error: "governance_enrolled_privilege_increase" }, { status: 409 });
  }

  // Two people to make an admin: with another owner or admin around, this waits for them.
  let promotion: Awaited<ReturnType<typeof gateRoleChange>>;
  try { promotion = await gateRoleChange({ org: principal.organizationId, membershipId: existing.id, userId, fromRole: existing.role, toRole: role, requestedBy: principal.userId }); }
  catch { return NextResponse.json({ ok: false, error: "admin_promotions_unavailable" }, { status: 503 }); }
  if (promotion.kind === "requested") return NextResponse.json({ ok: true, pending: true, promotionId: promotion.id }, { status: 202 });
  if (promotion.kind === "already_waiting") return NextResponse.json({ ok: false, error: "promotion_already_waiting" }, { status: 409 });

  const updated = await prisma.orgMembership.update({
    where: { userId_organizationId: { userId, organizationId: principal.organizationId } },
    // Owners and admins keep their full role: a move there clears any custom role.
    data: { role: role as OrgRole, ...(customRoleApplies(role) ? {} : { customRoleId: null }) },
    select: { userId: true, role: true, updatedAt: true },
  });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: principal.organizationId,
      kind: "workspace.member_role_changed",
      subjectKind: "workspace_member",
      subjectId: userId,
      summary: `Changed workspace role from ${existing.role} to ${updated.role}`,
      actorUserId: principal.userId,
    });
  } catch { /* role enforcement is authoritative even if audit telemetry is unavailable */ }

  return NextResponse.json({
    ok: true,
    data: { userId: updated.userId, role: updated.role, updatedAt: updated.updatedAt.toISOString() },
  });
}
