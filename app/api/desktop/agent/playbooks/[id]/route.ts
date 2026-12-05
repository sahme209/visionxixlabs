/** DELETE /api/desktop/agent/playbooks/[id] — forget a taught playbook in this workspace. */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deleteAgentPlaybook } from "@/lib/axiom/agentRuntime/agentPlaybooks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "DELETE /api/desktop/agent/playbooks/[id]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  const organizationId = String(session.organizationId);
  const result = await deleteAgentPlaybook(organizationId, id, { userId: String(session.userId), role: session.role ?? "unknown" }).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, error: "playbook_storage_unavailable" }, { status: 503 });
  if (result.forbidden) return NextResponse.json({ ok: false, error: "playbook_owner_required" }, { status: 403 });
  if (!result.deleted) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, actorUserId: String(session.userId), correlationId: request.headers.get("x-correlation-id") ?? `playbook_${id}`,
    kind: "agent.playbook_deleted", subjectKind: "agent_playbook", subjectId: id, summary: `Removed the Agent playbook "${result.name}"`, detailJson: { name: result.name },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: { id } });
}
