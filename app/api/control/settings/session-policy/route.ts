import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory, newCorrelationId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { DEFAULT_SESSION_HOURS, IDLE_POLICY_MINUTES, isIdlePolicyMinutes, isSessionPolicyHours } from "@/lib/auth/sessionPolicy";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * GET/PUT the workspace's session limits. Members read; owners change them.
 * maxSessionHours: sign in again this long after signing in (null = default).
 * idleMinutes: sign in again after this long with no activity in the browser (null = none).
 * PUT changes only the fields it sends.
 */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const row = await prisma.workspaceSessionPolicy.findUnique({ where: { organizationId: String(c.organizationId) }, select: { maxSessionHours: true, idleMinutes: true } }).catch(() => undefined);
  if (row === undefined) return NextResponse.json({ ok: false, error: "session_policy_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { maxSessionHours: row?.maxSessionHours ?? null, idleMinutes: row?.idleMinutes ?? null, idleOptions: IDLE_POLICY_MINUTES, defaultHours: DEFAULT_SESSION_HOURS, canEdit: c.roles.includes("owner") } }, { headers: noStore });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (!c.roles.includes("owner")) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { maxSessionHours?: unknown; idleMinutes?: unknown } | null;
  if (!body || typeof body !== "object" || (!("maxSessionHours" in body) && !("idleMinutes" in body))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  if ("maxSessionHours" in body && !(body.maxSessionHours === null || isSessionPolicyHours(body.maxSessionHours))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  if ("idleMinutes" in body && !(body.idleMinutes === null || isIdlePolicyMinutes(body.idleMinutes))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  const organizationId = String(c.organizationId);
  let next: { maxSessionHours: number | null; idleMinutes: number | null };
  let before: { maxSessionHours: number | null; idleMinutes: number | null };
  try {
    const current = await prisma.workspaceSessionPolicy.findUnique({ where: { organizationId }, select: { maxSessionHours: true, idleMinutes: true } });
    before = { maxSessionHours: current?.maxSessionHours ?? null, idleMinutes: current?.idleMinutes ?? null };
    next = {
      maxSessionHours: "maxSessionHours" in body ? (body.maxSessionHours as number | null) : before.maxSessionHours,
      idleMinutes: "idleMinutes" in body ? (body.idleMinutes as number | null) : before.idleMinutes,
    };
    if (next.maxSessionHours === null && next.idleMinutes === null) await prisma.workspaceSessionPolicy.deleteMany({ where: { organizationId } });
    else await prisma.workspaceSessionPolicy.upsert({ where: { organizationId }, create: { organizationId, ...next, updatedBy: String(c.userId) }, update: { ...next, updatedBy: String(c.userId) } });
  } catch {
    return NextResponse.json({ ok: false, error: "session_policy_unavailable" }, { status: 503, headers: noStore });
  }
  await recordAudit({
    organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(String(c.userId)), actorKind: "user",
    action: "governance.update", outcome: "success", entityRef: "session_policy", correlationId: newCorrelationId(), source: "live",
    detail: { kind: "session_policy", before, after: next },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: next }, { headers: noStore });
}
