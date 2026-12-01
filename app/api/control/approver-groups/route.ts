/**
 * Approver groups, such as a change advisory board.
 *   GET                                  list groups (members of the workspace)
 *   POST   { slug, name, memberUserIds } create (owners and admins)
 *   PUT    { slug, name, memberUserIds } replace (admins may only add members; owners may remove)
 *   DELETE ?slug=                        delete (owners; refused while an environment uses it)
 * Members must be accepted members of the workspace. Every change is audited with before and after.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { canEditGroup, MAX_GROUPS, validateApproverGroup } from "@/lib/releaseops/approverGroups";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  const isOwner = c.roles.includes("owner");
  return { organizationId: String(c.organizationId), userId: String(c.userId), isOwner, isAdmin: isOwner || c.roles.includes("admin") };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const groups = await prisma.approverGroup.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { slug: "asc" }, take: MAX_GROUPS, select: { id: true, slug: true, name: true, memberUserIds: true, updatedAt: true } });
    return NextResponse.json({ ok: true, data: { groups } }, { headers: noStore });
  } catch {
    return fail("approver_groups_unavailable", 503);
  }
}

async function write(request: NextRequest, mode: "create" | "replace"): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const parsed = validateApproverGroup(await request.json().catch(() => null));
  if (!parsed.ok) return fail(parsed.error, 400);
  const { slug, name, memberUserIds } = parsed.group;
  try {
    const accepted = await prisma.orgMembership.findMany({ where: { organizationId: ctx.organizationId, acceptedAt: { not: null }, userId: { in: memberUserIds } }, select: { userId: true } });
    const unknown = memberUserIds.filter((u) => !accepted.some((a) => a.userId === u));
    if (unknown.length) return fail("group_member_not_in_workspace", 400, { userIds: unknown });
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:approver_group:${ctx.organizationId}:${slug}`}, 0))`;
      const existing = await tx.approverGroup.findFirst({ where: { organizationId: ctx.organizationId, slug } });
      if (mode === "create") {
        if (existing) return { error: "group_exists", status: 409 } as const;
        if (!canEditGroup({ before: null, after: memberUserIds, isOwner: ctx.isOwner, isAdmin: ctx.isAdmin, actorId: ctx.userId })) return { error: "workspace_owner_required_to_add_yourself", status: 403 } as const;
        if ((await tx.approverGroup.count({ where: { organizationId: ctx.organizationId } })) >= MAX_GROUPS) return { error: "group_limit_reached", status: 409 } as const;
        const row = await tx.approverGroup.create({ data: { organizationId: ctx.organizationId, slug, name, memberUserIds, createdBy: ctx.userId } });
        return { row, before: null } as const;
      }
      if (!existing) return { error: "group_not_found", status: 404 } as const;
      const inUse = (await tx.environment.count({ where: { organizationId: ctx.organizationId, approverGroupId: existing.id } })) > 0;
      if (!canEditGroup({ before: existing.memberUserIds, after: memberUserIds, isOwner: ctx.isOwner, isAdmin: ctx.isAdmin, actorId: ctx.userId, inUse })) {
        const added = memberUserIds.some((u) => !existing.memberUserIds.includes(u));
        return { error: memberUserIds.includes(ctx.userId) && !existing.memberUserIds.includes(ctx.userId) ? "workspace_owner_required_to_add_yourself" : added && inUse ? "workspace_owner_required_to_add_approvers" : "workspace_owner_required_to_remove", status: 403 } as const;
      }
      const row = await tx.approverGroup.update({ where: { id: existing.id }, data: { name, memberUserIds } });
      return { row, before: existing.memberUserIds } as const;
    });
    if ("error" in outcome) return fail(outcome.error as string, outcome.status as number);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: mode === "create" ? "approver_group.created" : "approver_group.updated", subjectKind: "approver_group", subjectId: outcome.row.id, summary: `${mode === "create" ? "Created" : "Updated"} approver group ${name} (${memberUserIds.length} members)`, actorUserId: ctx.userId, detailJson: { slug, before: outcome.before, after: memberUserIds } }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: { group: { id: outcome.row.id, slug, name, memberUserIds } } }, { status: mode === "create" ? 201 : 200, headers: noStore });
  } catch {
    return fail("approver_groups_unavailable", 503);
  }
}

export const POST = (request: NextRequest) => write(request, "create");
export const PUT = (request: NextRequest) => write(request, "replace");

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isOwner) return fail("workspace_owner_required", 403);
  const slug = request.nextUrl.searchParams.get("slug") ?? "";
  try {
    const group = await prisma.approverGroup.findFirst({ where: { organizationId: ctx.organizationId, slug } });
    if (!group) return fail("group_not_found", 404);
    const inUse = await prisma.environment.findMany({ where: { organizationId: ctx.organizationId, approverGroupId: group.id }, select: { name: true }, take: 20 });
    if (inUse.length) return fail("group_in_use", 409, { environments: inUse.map((e) => e.name) });
    await prisma.approverGroup.delete({ where: { id: group.id } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "approver_group.deleted", subjectKind: "approver_group", subjectId: group.id, summary: `Deleted approver group ${group.name}`, actorUserId: ctx.userId, detailJson: { slug, before: group.memberUserIds } }).catch(() => undefined);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return fail("approver_groups_unavailable", 503);
  }
}
