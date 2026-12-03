/**
 * GET /api/desktop/gateway-requests
 * The Agent gateway requests waiting for a person's decision, for the desktop app's
 * Deployments → Approvals list: V19's own release gates (agent v19-desktop-release) and
 * requests from AI coding agents. Owners and admins decide them in the app
 * (POST /api/desktop/gateway-requests/{id}/decide) or on the web Agent gateway page.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { listGatewayRequests } from "@/lib/agentGateway/gatewayService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/gateway-requests", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const rows = await listGatewayRequests(String(session.organizationId), "pending").catch(() => null);
  if (!rows) return NextResponse.json({ ok: false, error: "gateway_requests_unavailable" }, { status: 503 });
  // Only requests a person can still decide: policy asked for approval and they have not expired.
  const requests = rows
    .filter((r) => r.status === "pending" && r.policyDecision === "require_approval")
    .map((r) => ({
      id: r.id, agentName: r.agentName, actionKind: r.actionKind, environment: r.environment, target: r.target, summary: r.summary,
      riskLevel: r.riskLevel, awaitingSecondApprover: r.awaitingSecondApprover,
      createdAt: new Date(r.createdAt).toISOString(), expiresAt: new Date(r.expiresAt).toISOString(),
    }));
  return NextResponse.json({ ok: true, data: { requests } }, { headers: { "Cache-Control": "no-store" } });
}
