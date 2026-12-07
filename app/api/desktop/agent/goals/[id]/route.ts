/**
 * PATCH /api/desktop/agent/goals/[id] { action: "stop" | "resume", note? }
 * Stop: the person who started the goal, or a workspace owner or admin.
 * Resume: only the person who started it (a goal works with their access). Audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { manageGoal, type GoalRepo } from "@/lib/axiom/agentRuntime/goalStore";
import { readBackgroundGoals } from "@/lib/axiom/agentRuntime/agentIdentityPolicy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<string, number> = {
  goal_action_invalid: 400, goal_not_found: 404, goal_not_yours: 403, goals_switched_off: 403,
  goal_already_finished: 409, goal_already_running: 409, goal_workspace_limit_reached: 409,
};

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "PATCH /api/desktop/agent/goals/[id]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  const body = await request.json().catch(() => null) as { action?: unknown; note?: unknown } | null;
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  try {
    // Stopping always works; setting a goal going again needs the admin switch, as starting one does.
    if (body?.action === "resume" && !(await readBackgroundGoals(organizationId))) return NextResponse.json({ ok: false, error: "goals_switched_off" }, { status: 403 });
    const args: Record<string, unknown> = { goalId: id, action: body?.action, ...(body?.note === undefined ? {} : { note: body.note }) };
    const result = await manageGoal(prisma as unknown as GoalRepo, { organizationId, userId, role: session.role }, args, event => appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, actorUserId: userId, correlationId: request.headers.get("x-correlation-id") ?? `goal_${id}`, subjectKind: "agent_goal", ...event,
    }).then(() => undefined));
    if (!result.ok) return NextResponse.json(result, { status: STATUS[result.error] ?? 400 });
    return NextResponse.json({ ok: true, data: result.result });
  } catch {
    return NextResponse.json({ ok: false, error: "goals_unavailable" }, { status: 503 });
  }
}
