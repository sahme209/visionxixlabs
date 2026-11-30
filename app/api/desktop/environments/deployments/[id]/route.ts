import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { serializeDeploymentExecution } from "@/lib/releaseops/deploymentExecutionResponder";
import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "GET /api/desktop/environments/deployments/:id",
    allowApiKey: false,
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const { id } = await params;
  const organizationId = String(session.organizationId);
  const observed = await observeDeploymentExecution({ organizationId, id, actorUserId: String(session.userId), correlationId: request.headers.get("x-correlation-id") });
  if (!observed.ok) return NextResponse.json({ ok: false, error: observed.error }, { status: observed.status });
  return NextResponse.json({ ok: true, data: serializeDeploymentExecution(observed.execution) });
}
