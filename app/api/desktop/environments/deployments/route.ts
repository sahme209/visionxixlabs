import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readReleaseRequestId } from "@/lib/releaseops/releaseRequestLink";
import { serializeDeploymentExecution, type DeploymentExecutionRepo } from "@/lib/releaseops/deploymentExecutionResponder";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "GET /api/desktop/environments/deployments",
    allowApiKey: false,
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const environmentId = request.nextUrl.searchParams.get("environmentId")?.trim() || undefined;
  // ?releaseRequestId= lists the deploys that carried out one release request.
  const releaseRequestId = readReleaseRequestId(request.nextUrl.searchParams.get("releaseRequestId"));
  if (releaseRequestId === null) return NextResponse.json({ ok: false, error: "invalid_release_request_id" }, { status: 400 });
  const repo = prisma as unknown as DeploymentExecutionRepo;
  const executions = await repo.deploymentExecution.findMany({
    where: { organizationId: String(session.organizationId), ...(environmentId ? { environmentId } : {}), ...(releaseRequestId ? { releaseRequestId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  // Settle up to five recent unfinished deployments so the list (and the promotion picker built from
  // it) shows outcomes even when nobody opened those deployments while they ran.
  const unsettled = executions.filter((e) => e.status !== "completed" && e.workflowRunId).slice(0, 5);
  const settled = new Map<string, (typeof executions)[number]>();
  await Promise.all(unsettled.map(async (e) => {
    const r = await observeDeploymentExecution({ organizationId: String(session.organizationId), id: e.id, actorUserId: String(session.userId) }).catch(() => null);
    if (r?.ok) settled.set(e.id, r.execution as (typeof executions)[number]);
  }));
  return NextResponse.json({ ok: true, data: { executions: executions.map((e) => serializeDeploymentExecution(settled.get(e.id) ?? e)) } });
}
