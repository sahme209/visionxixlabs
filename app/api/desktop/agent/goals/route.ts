/**
 * GET /api/desktop/agent/goals — the person's background goals (owners and admins see
 * every goal in the workspace) and whether an admin has turned background goals on.
 * Goals are started by asking the Agent in Build mode; see lib/axiom/agentRuntime/goals.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { listGoals, type GoalRepo } from "@/lib/axiom/agentRuntime/goalStore";
import { readBackgroundGoals } from "@/lib/axiom/agentRuntime/agentIdentityPolicy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/agent/goals", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  try {
    const [goals, enabled] = await Promise.all([
      listGoals(prisma as unknown as GoalRepo, { organizationId, userId, role: session.role }),
      readBackgroundGoals(organizationId),
    ]);
    return NextResponse.json({ ok: true, data: { enabled, goals: goals.map(goal => ({ ...goal, mine: goal.createdByUserId === userId })) } });
  } catch {
    return NextResponse.json({ ok: false, error: "goals_unavailable" }, { status: 503 });
  }
}
