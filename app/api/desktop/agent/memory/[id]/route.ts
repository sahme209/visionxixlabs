/**
 * DELETE /api/desktop/agent/memory/[id] — forget one of the person's own memories. Audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgetMemory, type MemoryRepo } from "@/lib/axiom/agentRuntime/agentMemoryStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "DELETE /api/desktop/agent/memory/[id]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  try {
    const result = await forgetMemory(prisma as unknown as MemoryRepo, { organizationId, userId }, id, event => appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, actorUserId: userId, correlationId: request.headers.get("x-correlation-id") ?? `agent_memory_${id}`, subjectKind: "agent_memory", ...event,
    }).then(() => undefined));
    if (!result.ok) return NextResponse.json(result, { status: 404 });
    return NextResponse.json({ ok: true, data: result.result });
  } catch {
    return NextResponse.json({ ok: false, error: "memory_unavailable" }, { status: 503 });
  }
}
