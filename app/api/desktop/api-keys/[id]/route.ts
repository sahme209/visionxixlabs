/** DELETE /api/desktop/api-keys/{id} — an owner or admin revokes one of this workspace's keys from the desktop app. */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "DELETE /api/desktop/api-keys/[id]", allowApiKey: false, requireWorkspaceAdmin: true });
  if (!principal) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403 });
  const { id } = await ctx.params;
  const organizationId = principal.organizationId;
  try {
    // Scoped to this workspace: another workspace's key id revokes nothing.
    const saved = await prisma.apiKey.updateMany({ where: { id, organizationId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "revoked_by_workspace_admin" } });
    if (saved.count !== 1) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    // As in the cockpit: what the key asked for and hasn't started is cancelled.
    await prisma.agentGatewayRequest.updateMany({ where: { organizationId, apiKeyId: id, status: { in: ["pending", "approved"] }, outcome: null }, data: { status: "rejected", decisionNote: "Cancelled: the agent's API key was revoked." } }).catch(() => undefined);
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "api_key.revoked", subjectKind: "api_key", subjectId: id, summary: "Workspace admin revoked an API key from the desktop app", actorUserId: principal.userId }); } catch { /* best-effort */ }
    return NextResponse.json({ ok: true, data: { revoked: true } });
  } catch {
    return NextResponse.json({ ok: false, error: "api_keys_unavailable" }, { status: 503 });
  }
}
