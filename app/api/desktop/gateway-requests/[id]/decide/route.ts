/**
 * POST /api/desktop/gateway-requests/{id}/decide { decision: "approve" | "reject", note }
 * A workspace owner or admin on a paired desktop session decides an Agent gateway request,
 * such as V19's own desktop release gate. Same rules and audit as the web Agent gateway:
 * separation of duties, approver groups, two-person lanes, expiry and a recorded reason.
 */
import { NextResponse, type NextRequest } from "next/server";
import { settleGatesAfterResponse } from "@/lib/externalGates/externalGateService";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { decideGatewayRequest } from "@/lib/agentGateway/gatewayService";
import { recordReachAfterDecision } from "@/lib/reach/reachStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "agent:approve", requireWorkspaceAdmin: true, allowApiKey: false, route: "POST /api/desktop/gateway-requests/{id}/decide" });
  if (!session || session.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const body = await request.json().catch(() => null) as { decision?: unknown; note?: unknown; reachDigest?: unknown } | null;
  if (body?.decision !== "approve" && body?.decision !== "reject") return NextResponse.json({ ok: false, error: "invalid_decision" }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id: String(session.userId) }, select: { email: true } }).catch(() => null);
  const r = await decideGatewayRequest({ organizationId: String(session.organizationId), userId: String(session.userId), userEmail: user?.email ?? null, id, decision: body.decision, note: body.note });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
  settleGatesAfterResponse(String(session.organizationId), id);
  recordReachAfterDecision({ organizationId: String(session.organizationId), userId: String(session.userId), subject: { kind: "gateway", id }, decision: body.decision, seenDigest: body.reachDigest });
  return NextResponse.json({ ok: true, data: { status: r.request.status, awaitingSecondApprover: r.request.awaitingSecondApprover } }, { headers: { "Cache-Control": "no-store" } });
}
