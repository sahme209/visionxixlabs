/**
 * GET  /api/desktop/agent/memory — what the person asked the Agent to remember (their own only).
 * POST /api/desktop/agent/memory { text } — add a memory by hand from the Details panel.
 * See lib/axiom/agentRuntime/agentMemory.ts. Saves are audited with the id, never the text.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { listMemories, memoryView, saveMemory, type MemoryRepo } from "@/lib/axiom/agentRuntime/agentMemoryStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<string, number> = { memory_text_required: 400, memory_text_too_long: 400, memory_looks_secret: 400, memory_limit_reached: 409 };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/agent/memory", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  try {
    const rows = await listMemories(prisma as unknown as MemoryRepo, { organizationId: String(session.organizationId), userId: String(session.userId) });
    return NextResponse.json({ ok: true, data: { memories: rows.map(memoryView) } });
  } catch {
    return NextResponse.json({ ok: false, error: "memory_unavailable" }, { status: 503 });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/agent/memory", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const body = await request.json().catch(() => null) as { text?: unknown } | null;
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  try {
    const result = await saveMemory(prisma as unknown as MemoryRepo, { organizationId, userId }, { text: body?.text }, event => appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId, actorUserId: userId, correlationId: request.headers.get("x-correlation-id") ?? `agent_memory_${Date.now()}`, subjectKind: "agent_memory", ...event,
    }).then(() => undefined));
    if (!result.ok) return NextResponse.json(result, { status: STATUS[result.error] ?? 400 });
    return NextResponse.json({ ok: true, data: result.result });
  } catch {
    return NextResponse.json({ ok: false, error: "memory_unavailable" }, { status: 503 });
  }
}
