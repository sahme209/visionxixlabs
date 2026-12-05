/**
 * AI coding agent identities (Governance → Branch deploy rules → AI coding agents). V19 knows the common
 * agents' marks (lib/releaseops/agentAuthorship.ts); a workspace adds the ones its own agents use.
 *   GET                                     built-in list plus this workspace's additions (members)
 *   POST   { kind, value, vendor }          add one (owners and admins)
 *   DELETE ?id=…                            remove one (owners and admins); pauses while Governance is enrolled
 * Every change is audited. Removing an identity weakens what the "AI agent changes" deploy rule catches,
 * so it follows the same configuration-change guard as removing a deploy rule.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { BUILT_IN_AGENT_IDENTITIES, normalizeAgentIdentity } from "@/lib/releaseops/agentAuthorship";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (status: number, body: unknown) => NextResponse.json(body, { status, headers: noStore });
const fail = (error: string, status: number) => send(status, { ok: false, error });
const MAX_IDENTITIES = 200;

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: c.roles.includes("owner") || c.roles.includes("admin") };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const rows = await prisma.agentIdentity.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "asc" }, take: MAX_IDENTITIES, select: { id: true, kind: true, value: true, vendor: true, createdAt: true } });
    return send(200, { ok: true, data: { canManage: ctx.isAdmin, builtIn: BUILT_IN_AGENT_IDENTITIES.map(({ kind, value, vendor }) => ({ kind, value, vendor })), custom: rows } });
  } catch {
    return fail("agent_identities_unavailable", 503);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const identity = normalizeAgentIdentity((await request.json().catch(() => null)) ?? {});
  if (!identity) return fail("invalid_agent_identity", 400);
  if (BUILT_IN_AGENT_IDENTITIES.some((b) => b.kind === identity.kind && b.value.toLowerCase() === identity.value.toLowerCase())) return fail("agent_identity_built_in", 409);
  try {
    const count = await prisma.agentIdentity.count({ where: { organizationId: ctx.organizationId } });
    if (count >= MAX_IDENTITIES) return fail("agent_identity_limit", 409);
    const row = await prisma.agentIdentity.create({ data: { organizationId: ctx.organizationId, kind: identity.kind, value: identity.value, vendor: identity.vendor, createdBy: ctx.userId }, select: { id: true, kind: true, value: true, vendor: true, createdAt: true } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "governance.agent_identity_added", subjectKind: "agent_identity", subjectId: row.id, summary: `Added AI coding agent identity ${identity.kind} "${identity.value}" (${identity.vendor})`, actorUserId: ctx.userId }).catch(() => undefined);
    return send(201, { ok: true, data: row });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return fail("agent_identity_exists", 409);
    return fail("agent_identities_unavailable", 503);
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return fail("not_found", 404);
  try {
    if (!await workspaceUnenrolled(ctx.organizationId)) return fail("governance_configuration_mutation_unavailable", 409);
    const row = await prisma.agentIdentity.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { kind: true, value: true, vendor: true } });
    if (!row) return fail("not_found", 404);
    await prisma.agentIdentity.deleteMany({ where: { id, organizationId: ctx.organizationId } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "governance.agent_identity_removed", subjectKind: "agent_identity", subjectId: id, summary: `Removed AI coding agent identity ${row.kind} "${row.value}" (${row.vendor})`, actorUserId: ctx.userId }).catch(() => undefined);
    return send(200, { ok: true, data: { id } });
  } catch {
    return fail("agent_identities_unavailable", 503);
  }
}
