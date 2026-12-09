/**
 * Approval hand-offs from the desktop app (Deployments → Approvals).
 *
 * GET  → { on, mine: HandoffView[], byRequest: { [requestId]: HandoffView } }: whether hand-offs are switched on
 *        in this workspace, and the signed-in person's hand-offs (active ones and the last 14 days).
 * POST { requestId, note }                                            → hand one waiting deploy approval to the Agent.
 * POST { environmentId, repositoryFullName?, days, maxUses, maxFiles?, allowMigrations?, note } → a standing hand-off.
 *
 * Only a desktop sign-in (never an API key) can hand over an approval: it is a person's decision.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { activeHandoffsByRequest, grantRequestHandoff, grantStandingHandoff, handoffsSwitchedOn, listHandoffs } from "@/lib/approvalHandoff/handoffServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/approval-handoffs", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId); const userId = String(session.userId);
  try {
    const [on, mine, byRequest] = await Promise.all([handoffsSwitchedOn(organizationId), listHandoffs(organizationId, { grantedBy: userId }), activeHandoffsByRequest(organizationId, userId)]);
    return NextResponse.json({ ok: true, data: { on, mine, byRequest, isAdmin: session.role === "owner" || session.role === "admin" } }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "approval_handoffs_unavailable" }, { status: 503 });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/approval-handoffs", allowApiKey: false });
  if (!session || session.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const ctx = { organizationId: String(session.organizationId), userId: String(session.userId) };
  try {
    const r = typeof body.requestId === "string"
      ? await grantRequestHandoff(ctx, { requestId: body.requestId, note: body.note })
      : await grantStandingHandoff(ctx, { environmentId: body.environmentId, repositoryFullName: body.repositoryFullName, days: body.days, maxUses: body.maxUses, maxFiles: body.maxFiles, allowMigrations: body.allowMigrations, note: body.note });
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error, message: r.message }, { status: r.error === "handoffs_off" || r.error === "not_an_approver" || r.error === "own_request" || r.error === "fresh_tap_required" || r.error === "deploys_only" || r.error === "not_a_commit" ? 403 : r.error === "request_not_found" || r.error === "environment_not_found" ? 404 : r.error === "note_required" || r.error.startsWith("invalid_") ? 400 : 409 });
    return NextResponse.json({ ok: true, data: { handoff: r.handoff } });
  } catch {
    return NextResponse.json({ ok: false, error: "approval_handoffs_unavailable" }, { status: 503 });
  }
}
