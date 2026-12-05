/**
 * GET /api/desktop/agent/routines — the person's scheduled Agent tasks and watches
 * (owners and admins see every routine in the workspace). Routines are created by
 * asking the Agent; see lib/axiom/agentRuntime/routines.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { listRoutines, type RoutineRepo } from "@/lib/axiom/agentRuntime/routineStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/agent/routines", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  try {
    const routines = await listRoutines(prisma as unknown as RoutineRepo, { organizationId: String(session.organizationId), userId: String(session.userId), role: session.role });
    return NextResponse.json({ ok: true, data: { routines } });
  } catch {
    return NextResponse.json({ ok: false, error: "routines_unavailable" }, { status: 503 });
  }
}
