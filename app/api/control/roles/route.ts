import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { validateCustomRole } from "@/lib/desktop/customRoleCapabilities";
import { parseScopeInput } from "@/lib/iam/environmentScope";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const MAX_ROLES = 25;

/**
 * Workspace custom roles: built-in roles with capabilities removed. Members can see them; owners and
 * admins create, change and delete them. Deleting a role removes it from every member in the same
 * transaction, so no member is left pointing at a missing role.
 */
async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}
async function audit(ctx: { organizationId: string; userId: string }, kind: string, id: string, detail: Record<string, unknown>) {
  try { await auditRecord({ organizationId: ctx.organizationId as OrganizationId, actorUserId: ctx.userId as UserId, action: "governance.update", outcome: "success", entityRef: `workspace_custom_role:${id}`, correlationId: randomUUID() as CorrelationId, detail: { kind, ...detail } }); } catch { /* best-effort */ }
}
const roleSelect = { id: true, name: true, description: true, removedCapabilities: true, updatedAt: true } as const;
const isMissingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";

/** The environments a request names, checked against this workspace's environments. Absent = leave as is. */
async function environmentsFrom(organizationId: string, body: { environmentIds?: unknown } | null): Promise<{ ok: true; environmentIds: string[] | undefined } | { ok: false; error: string; status: number }> {
  if (!body || body.environmentIds === undefined) return { ok: true, environmentIds: undefined };
  const known = (await prisma.environment.findMany({ where: { organizationId }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 500 })).map((e) => e.id);
  const parsed = parseScopeInput(body.environmentIds, known);
  return parsed.ok ? { ok: true, environmentIds: parsed.environmentIds } : { ok: false, error: parsed.error, status: 400 };
}

/** Saves which environments a role covers. An empty list clears the limit (every environment). */
async function saveScope(ctx: { organizationId: string; userId: string }, roleId: string, environmentIds: string[]) {
  if (environmentIds.length === 0) {
    await prisma.workspaceCustomRoleScope.deleteMany({ where: { roleId, organizationId: ctx.organizationId } }).catch((e) => { if (!isMissingTable(e)) throw e; });
    return;
  }
  await prisma.workspaceCustomRoleScope.upsert({ where: { roleId }, create: { roleId, organizationId: ctx.organizationId, environmentIds, updatedBy: ctx.userId }, update: { environmentIds, updatedBy: ctx.userId } });
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const [roles, members, environments] = await Promise.all([
      prisma.workspaceCustomRole.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { name: "asc" }, take: MAX_ROLES, select: roleSelect }),
      prisma.orgMembership.findMany({ where: { organizationId: ctx.organizationId, acceptedAt: { not: null } }, take: 500, select: { userId: true, role: true, customRoleId: true } }),
      prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "asc" }, take: 500, select: { id: true, name: true, tier: true } }),
    ]);
    // Which environments each role covers. A missing table means no role is limited yet; any other failure is said.
    let scopes: Array<{ roleId: string; environmentIds: string[] }> | null;
    try {
      scopes = await prisma.workspaceCustomRoleScope.findMany({ where: { organizationId: ctx.organizationId }, select: { roleId: true, environmentIds: true } });
    } catch (e) { scopes = isMissingTable(e) ? [] : null; }
    const byRole = new Map((scopes ?? []).map((x) => [x.roleId, x.environmentIds]));
    const withScopes = roles.map((r) => ({ ...r, environmentIds: scopes === null ? undefined : (byRole.get(r.id)?.length ? byRole.get(r.id)! : null) }));
    return NextResponse.json({ ok: true, data: { canEdit: ctx.isAdmin, roles: withScopes, members, environments, scopesReadable: scopes !== null } }, { headers: noStore });
  } catch { return fail("roles_unavailable", 503); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const body = await request.json().catch(() => null) as { environmentIds?: unknown } | null;
  try {
    const envs = await environmentsFrom(ctx.organizationId, body);
    if (!envs.ok) return fail(envs.error, envs.status);
    const v = validateCustomRole(body, { limitsEnvironments: Boolean(envs.environmentIds?.length) });
    if (!v.ok) return fail(v.error, 400);
    if ((await prisma.workspaceCustomRole.count({ where: { organizationId: ctx.organizationId } })) >= MAX_ROLES) return fail("role_limit_reached", 409);
    const row = await prisma.workspaceCustomRole.create({ data: { organizationId: ctx.organizationId, ...v.role, createdByUserId: ctx.userId }, select: roleSelect });
    if (envs.environmentIds?.length) {
      try { await saveScope(ctx, row.id, envs.environmentIds); }
      catch {
        // Never leave a role that was meant to be limited covering every environment.
        await prisma.workspaceCustomRole.deleteMany({ where: { id: row.id, organizationId: ctx.organizationId } }).catch(() => undefined);
        return fail("role_scope_unavailable", 503);
      }
    }
    await audit(ctx, "custom_role.create", row.id, { name: row.name, removed: row.removedCapabilities, environmentIds: envs.environmentIds ?? null });
    return NextResponse.json({ ok: true, data: { ...row, environmentIds: envs.environmentIds?.length ? envs.environmentIds : null } }, { status: 201, headers: noStore });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return fail("role_name_taken", 409);
    return fail("roles_unavailable", 503);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const body = await request.json().catch(() => null) as { id?: unknown; environmentIds?: unknown } | null;
  if (!body || typeof body.id !== "string" || body.id.length > 64) return fail("invalid_payload", 400);
  const id = body.id;
  try {
    const envs = await environmentsFrom(ctx.organizationId, body);
    if (!envs.ok) return fail(envs.error, envs.status);
    let limits = Boolean(envs.environmentIds?.length);
    if (envs.environmentIds === undefined) {
      // The form didn't send environments: keep the stored limit, and let it count as what the role restricts.
      const stored = await prisma.workspaceCustomRoleScope.findUnique({ where: { roleId: id }, select: { organizationId: true, environmentIds: true } }).catch((e) => { if (isMissingTable(e)) return null; throw e; });
      limits = Boolean(stored && stored.organizationId === ctx.organizationId && stored.environmentIds.length);
    }
    const v = validateCustomRole(body, { limitsEnvironments: limits });
    if (!v.ok) return fail(v.error, 400);
    const r = await prisma.workspaceCustomRole.updateMany({ where: { id, organizationId: ctx.organizationId }, data: v.role });
    if (r.count !== 1) return fail("role_not_found", 404);
    if (envs.environmentIds !== undefined) {
      try { await saveScope(ctx, id, envs.environmentIds); }
      catch { return fail("role_scope_unavailable", 503); }
    }
    await audit(ctx, "custom_role.update", id, { name: v.role.name, removed: v.role.removedCapabilities, ...(envs.environmentIds !== undefined ? { environmentIds: envs.environmentIds.length ? envs.environmentIds : null } : {}) });
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return fail("role_name_taken", 409);
    return fail("roles_unavailable", 503);
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const body = z.object({ id: z.string().min(1).max(64) }).strict().safeParse(await request.json().catch(() => null));
  if (!body.success) return fail("invalid_payload", 400);
  try {
    const removed = await prisma.$transaction(async (tx) => {
      await tx.orgMembership.updateMany({ where: { organizationId: ctx.organizationId, customRoleId: body.data.id }, data: { customRoleId: null } });
      return (await tx.workspaceCustomRole.deleteMany({ where: { id: body.data.id, organizationId: ctx.organizationId } })).count;
    });
    // Its environment limit goes too (best-effort: a stale row points at no role and is never read).
    if (removed === 1) await prisma.workspaceCustomRoleScope.deleteMany({ where: { roleId: body.data.id, organizationId: ctx.organizationId } }).catch(() => undefined);
    if (removed !== 1) return fail("role_not_found", 404);
    await audit(ctx, "custom_role.delete", body.data.id, {});
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch { return fail("roles_unavailable", 503); }
}
