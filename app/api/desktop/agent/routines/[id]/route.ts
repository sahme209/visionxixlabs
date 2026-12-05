/**
 * PATCH /api/desktop/agent/routines/[id] { action: "pause" | "resume" | "delete" }
 * Only the person who set the routine up, or a workspace owner or admin. Audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { manageRoutine, type RoutineRepo } from "@/lib/axiom/agentRuntime/routineStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<string, number> = { routine_action_invalid: 400, routine_not_found: 404, routine_not_yours: 403, routine_limit_reached: 409 };

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "PATCH /api/desktop/agent/routines/[id]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  const body = await request.json().catch(() => null) as { action?: unknown } | null;
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  try {
    const result = await manageRoutine(prisma as unknown as RoutineRepo, { organizationId, userId, role: session.role }, { routineId: id, action: body?.action }, event => appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, actorUserId: userId, correlationId: request.headers.get("x-correlation-id") ?? `routine_${id}`, subjectKind: "agent_routine", ...event,
    }).then(() => undefined));
    if (!result.ok) return NextResponse.json(result, { status: STATUS[result.error] ?? 400 });
    return NextResponse.json({ ok: true, data: result.result });
  } catch {
    return NextResponse.json({ ok: false, error: "routines_unavailable" }, { status: 503 });
  }
}
