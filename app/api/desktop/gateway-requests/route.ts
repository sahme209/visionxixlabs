/**
 * GET /api/desktop/gateway-requests
 * The Agent gateway requests waiting for a person's decision, for the desktop app's
 * Deployments → Approvals list: V19's own release gates (agent v19-desktop-release) and
 * requests from AI coding agents. Owners and admins decide them in the app
 * (POST /api/desktop/gateway-requests/{id}/decide) or on the web Agent gateway page.
 *
 * Each request that names a workspace environment carries its environment id and the preview-window
 * looks recorded on it, so "See it running" can offer that environment's registered addresses. `toCheck`
 * lists requests approved in the last day (running, or reported finished by the agent) that name an
 * environment: an agent's "succeeded" is its own report, and a person can look and have that recorded.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { closeSupersededGatewayRequests, describeGatewayDeciders, listGatewayRequests } from "@/lib/agentGateway/gatewayService";
import { requestHeadline } from "@/lib/agentGateway/whoCanDecide";
import { prisma } from "@/lib/db";
import { listPreviewVisitsForGatewayRequests } from "@/lib/preview/previewStore";
import { gatewayLookPhase } from "@/lib/preview/previewKernel";

const CHECK_WINDOW_MS = 24 * 60 * 60_000;

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/gateway-requests", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  // A request asked again (a release run started again) closes the older one first.
  await closeSupersededGatewayRequests(organizationId);
  const rows = await listGatewayRequests(organizationId).catch(() => null);
  if (!rows) return NextResponse.json({ ok: false, error: "gateway_requests_unavailable" }, { status: 503 });
  const now = Date.now();
  // Only requests a person can still decide: policy asked for approval and they have not expired.
  const pending = rows.filter((r) => r.status === "pending" && r.policyDecision === "require_approval");
  const recent = rows.filter((r) => r.environmentId && r.decidedAt && now - new Date(r.decidedAt).getTime() < CHECK_WINDOW_MS && (r.status === "approved" || r.status === "completed" || r.status === "failed")).slice(0, 10);
  const visits = await listPreviewVisitsForGatewayRequests(organizationId, [...pending, ...recent].filter((r) => r.environmentId).map((r) => r.id), String(session.userId)).catch(() => new Map());
  const looks = (r: (typeof rows)[number]) => (visits.get(r.id) ?? []).map((visit: { startedAt: string }) => ({ ...visit, phase: gatewayLookPhase(visit.startedAt, { decidedAt: r.decidedAt, outcomeAt: r.outcomeAt }) }));
  // Who can decide each one, said before anyone presses Approve. Best-effort: omitted when unreadable.
  const viewerEmail = await prisma.user.findUnique({ where: { id: String(session.userId) }, select: { email: true } }).then((u) => u?.email ?? null).catch(() => null);
  const who = await describeGatewayDeciders(organizationId, pending, { userId: String(session.userId), email: viewerEmail, roles: session.role ? [session.role] : [] }).catch(() => null);
  const requests = pending.map((r) => ({
    id: r.id, agentName: r.agentName, actionKind: r.actionKind, environment: r.environment, environmentId: r.environmentId, target: r.target, summary: r.summary,
    riskLevel: r.riskLevel, awaitingSecondApprover: r.awaitingSecondApprover,
    createdAt: new Date(r.createdAt).toISOString(), expiresAt: new Date(r.expiresAt).toISOString(), visits: looks(r),
    headline: requestHeadline(r.summary, `${r.actionKind} ${r.target}`),
    who: (() => { const w = who?.get(r.id); return w ? { canDecide: w.canDecide, sentence: w.sentence, nobody: w.nobody } : null; })(),
  }));
  const toCheck = recent.map((r) => ({
    id: r.id, agentName: r.agentName, environment: r.environment, environmentId: r.environmentId, target: r.target, summary: r.summary,
    decidedAt: new Date(r.decidedAt!).toISOString(), outcome: r.outcome ?? null, outcomeAt: r.outcomeAt ? new Date(r.outcomeAt).toISOString() : null, visits: looks(r),
  }));
  return NextResponse.json({ ok: true, data: { requests, toCheck } }, { headers: { "Cache-Control": "no-store" } });
}
