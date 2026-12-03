/**
 * Live canary and blue-green rollouts for the desktop app.
 * GET  — rollouts V19 is steering now, with their traffic weight and latest decision. Any member.
 * POST — { executionId, control: pause | resume | promote | abort }. Owners and admins; audited. The
 *        deploy workflow reads the control at its next step.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isManualControl } from "@/lib/releaseops/progressiveRollout";
import { applyRolloutControl, listActiveRollouts } from "@/lib/releaseops/rolloutControls";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

export async function GET(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/rollouts", allowApiKey: false, requiredCapability: "workspace:read" });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, ...noStore });
  try {
    const rollouts = await listActiveRollouts(prisma as never, principal.organizationId);
    return NextResponse.json({ ok: true, data: { rollouts, canControl: principal.role === "owner" || principal.role === "admin" } }, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "rollouts_unavailable" }, { status: 503, ...noStore });
  }
}

const STATUS: Record<string, number> = { deployment_execution_not_found: 404, rollout_not_configured: 409, deployment_finished: 409, rollout_finished: 409 };

export async function POST(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/rollouts", allowApiKey: false, requireWorkspaceAdmin: true });
  if (!principal) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, ...noStore });
  const body = await request.json().catch(() => null) as { executionId?: unknown; control?: unknown; reason?: unknown } | null;
  const executionId = typeof body?.executionId === "string" ? body.executionId.trim() : "";
  const control = body?.control;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(executionId) || !isManualControl(control)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, ...noStore });
  try {
    const r = await applyRolloutControl(prisma as never, { organizationId: principal.organizationId, executionId, control, actorUserId: principal.userId, reason: typeof body?.reason === "string" ? body.reason : undefined });
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: STATUS[r.error] ?? 409, ...noStore });
    return NextResponse.json({ ok: true, data: { control: r.control } }, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "rollouts_unavailable" }, { status: 503, ...noStore });
  }
}
