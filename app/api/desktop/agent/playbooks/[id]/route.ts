/**
 * PATCH  /api/desktop/agent/playbooks/[id] — edit a taught playbook (name, description, steps).
 * DELETE /api/desktop/agent/playbooks/[id] — forget a taught playbook in this workspace.
 * Only the person who taught it, or a workspace owner or admin, may change it.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deleteAgentPlaybook, updateAgentPlaybook } from "@/lib/axiom/agentRuntime/agentPlaybooks";
import { parsePlaybookInput } from "@/lib/axiom/agentRuntime/appControl";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "PATCH /api/desktop/agent/playbooks/[id]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  const input = parsePlaybookInput(await request.json().catch(() => null));
  if (!input.ok) return NextResponse.json({ ok: false, error: input.error }, { status: 400 });
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  const result = await updateAgentPlaybook({ organizationId, id, actor: { userId, role: session.role ?? "unknown" }, name: input.name, description: input.description, plan: input.plan });
  if (!result.ok) {
    const status = result.error === "not_found" ? 404 : result.error === "playbook_owner_required" ? 403 : result.error === "playbook_name_taken" ? 409 : 503;
    return NextResponse.json(result, { status });
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, actorUserId: userId, correlationId: request.headers.get("x-correlation-id") ?? `playbook_${id}`,
    kind: "agent.playbook_updated", subjectKind: "agent_playbook", subjectId: id,
    summary: result.previousName === result.playbook.name ? `Edited the Agent playbook "${result.playbook.name}" (${result.playbook.plan.steps.length} steps)` : `Edited the Agent playbook "${result.previousName}", now "${result.playbook.name}" (${result.playbook.plan.steps.length} steps)`,
    detailJson: { name: result.playbook.name, previousName: result.previousName, steps: result.playbook.plan.steps.map(step => step.action === "open_view" ? `open_view:${step.view}` : step.action === "wait" ? "wait" : step.action === "preview" ? `preview:${step.host}` : `${step.action}:${step.target}`) },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: { playbook: result.playbook } });
}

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
