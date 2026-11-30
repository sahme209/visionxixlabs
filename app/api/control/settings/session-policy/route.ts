import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory, newCorrelationId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { DEFAULT_SESSION_HOURS, isSessionPolicyHours } from "@/lib/auth/sessionPolicy";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

/** GET/PUT the workspace's session length. Members read; owners change it. maxSessionHours null = default. */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const row = await prisma.workspaceSessionPolicy.findUnique({ where: { organizationId: String(c.organizationId) }, select: { maxSessionHours: true } }).catch(() => undefined);
  if (row === undefined) return NextResponse.json({ ok: false, error: "session_policy_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { maxSessionHours: row?.maxSessionHours ?? null, defaultHours: DEFAULT_SESSION_HOURS, canEdit: c.roles.includes("owner") } }, { headers: noStore });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (!c.roles.includes("owner")) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { maxSessionHours?: unknown } | null;
  const hours = body?.maxSessionHours;
  if (!(hours === null || isSessionPolicyHours(hours))) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  const organizationId = String(c.organizationId);
  try {
    if (hours === null) await prisma.workspaceSessionPolicy.deleteMany({ where: { organizationId } });
    else await prisma.workspaceSessionPolicy.upsert({ where: { organizationId }, create: { organizationId, maxSessionHours: hours, updatedBy: String(c.userId) }, update: { maxSessionHours: hours, updatedBy: String(c.userId) } });
  } catch {
    return NextResponse.json({ ok: false, error: "session_policy_unavailable" }, { status: 503, headers: noStore });
  }
  await recordAudit({
    organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(String(c.userId)), actorKind: "user",
    action: "governance.update", outcome: "success", entityRef: "session_policy", correlationId: newCorrelationId(), source: "live",
    detail: { kind: "session_policy", maxSessionHours: hours },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: { maxSessionHours: hours } }, { headers: noStore });
}
