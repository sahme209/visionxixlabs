/**
 * GET  /api/desktop/agent/playbooks  — the workspace's taught playbooks.
 * POST /api/desktop/agent/playbooks  — save one the person just recorded in the desktop app.
 *
 * A playbook only describes steps; running one still needs App control switched on by an
 * admin, and every step passes the same blocked-control checks as an Agent plan.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { parsePlaybookInput } from "@/lib/axiom/agentRuntime/appControl";
import { listAgentPlaybooks, MAX_PLAYBOOKS_PER_WORKSPACE, saveAgentPlaybook } from "@/lib/axiom/agentRuntime/agentPlaybooks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/agent/playbooks", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const playbooks = await listAgentPlaybooks(String(session.organizationId), MAX_PLAYBOOKS_PER_WORKSPACE);
  return NextResponse.json({ ok: true, data: { playbooks } });
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/agent/playbooks", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const input = parsePlaybookInput(await request.json().catch(() => null));
  if (!input.ok) return NextResponse.json({ ok: false, error: input.error }, { status: 400 });
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  const saved = await saveAgentPlaybook({ organizationId, userId, name: input.name, description: input.description, plan: input.plan });
  if (!saved.ok) return NextResponse.json(saved, { status: saved.error === "playbook_storage_unavailable" ? 503 : 409 });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, actorUserId: userId, correlationId: request.headers.get("x-correlation-id") ?? `playbook_${saved.playbook.id}`,
    kind: "agent.playbook_saved", subjectKind: "agent_playbook", subjectId: saved.playbook.id,
    summary: `Taught the Agent "${saved.playbook.name}" (${saved.playbook.plan.steps.length} steps)`,
    detailJson: { name: saved.playbook.name, steps: saved.playbook.plan.steps.map(step => step.action === "open_view" ? `open_view:${step.view}` : step.action === "wait" ? "wait" : step.action === "preview" ? `preview:${step.host}` : `${step.action}:${step.target}`) },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, data: { playbook: saved.playbook } });
}
