/**
 * Deployment outputs: values a deploy workflow produced, passed to the next stage.
 *
 * POST /api/v1/deployments/{id}/outputs — body { outputs: { name: value, ... } }. The workflow reports
 *      values while it runs (or up to 15 minutes after V19 saw it complete). Reporting the same name again
 *      overwrites it. At most 50 per deployment; values that look like credentials are refused.
 * GET  /api/v1/deployments/{id}/outputs — this deployment's outputs and, when it promotes from an earlier
 *      deployment, that deployment's outputs (`promotedFrom`), so staging reads what dev produced.
 *
 * Auth: Bearer API key with `deploy:outputs`. Workflows dispatched by V19 receive the deployment id as the
 * `v19_execution` input.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { acceptsOutputs, mergeOutputs, readOutputs, validateOutputs } from "@/lib/releaseops/deploymentOutputs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const SELECT = { id: true, environmentId: true, status: true, completedAt: true, outputs: true, promotedFromExecutionId: true, updatedAt: true } as const;
const notFound = () => NextResponse.json({ ok: false, error: "deployment_execution_not_found" }, { status: 404, headers: noStore });
const unavailable = () => NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503, headers: noStore });

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:outputs", "GET /api/v1/deployments/{id}/outputs");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return notFound();
  try {
    const row = await prisma.deploymentExecution.findFirst({ where: { id, organizationId: auth.organizationId }, select: SELECT });
    if (!row) return notFound();
    const previous = row.promotedFromExecutionId
      ? await prisma.deploymentExecution.findFirst({ where: { id: row.promotedFromExecutionId, organizationId: auth.organizationId }, select: SELECT })
      : null;
    return NextResponse.json({
      ok: true,
      data: {
        id: row.id, environmentId: row.environmentId, outputs: readOutputs(row.outputs),
        promotedFrom: previous ? { id: previous.id, environmentId: previous.environmentId, outputs: readOutputs(previous.outputs) } : null,
      },
    }, { headers: noStore });
  } catch {
    return unavailable();
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:outputs", "POST /api/v1/deployments/{id}/outputs");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return notFound();
  const body = await readJson(req, 256 * 1024);
  if (body instanceof NextResponse) return body;
  const raw = typeof body.value === "object" && body.value !== null ? (body.value as { outputs?: unknown }).outputs : undefined;
  const valid = validateOutputs(raw);
  if (!valid.ok) return NextResponse.json(valid, { status: 422, headers: noStore });
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await prisma.deploymentExecution.findFirst({ where: { id, organizationId: auth.organizationId }, select: SELECT });
      if (!row) return notFound();
      if (!acceptsOutputs(row, new Date())) return NextResponse.json({ ok: false, error: "deployment_finished", detail: "Outputs are taken while the deployment runs and up to 15 minutes after it completes." }, { status: 409, headers: noStore });
      const merged = mergeOutputs(row.outputs, valid.outputs);
      if (!merged.ok) return NextResponse.json(merged, { status: 422, headers: noStore });
      // Only write over the version read, so two steps reporting at once both land.
      const written = await prisma.deploymentExecution.updateMany({ where: { id, organizationId: auth.organizationId, updatedAt: row.updatedAt }, data: { outputs: merged.outputs } });
      if (written.count === 1) {
        await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: auth.organizationId, kind: "deployment.outputs_recorded", subjectKind: "deployment_execution", subjectId: id, outcome: "ok", summary: `Recorded ${Object.keys(valid.outputs).length} deployment output(s): ${Object.keys(valid.outputs).slice(0, 10).join(", ")}`, actorUserId: null, detailJson: { apiKeyId: auth.apiKeyId, names: Object.keys(valid.outputs) } }).catch(() => false);
        return NextResponse.json({ ok: true, data: { id, outputs: merged.outputs } }, { headers: noStore });
      }
    }
    return NextResponse.json({ ok: false, error: "outputs_conflict", detail: "Another step updated this deployment's outputs at the same time. Retry." }, { status: 409, headers: noStore });
  } catch {
    return unavailable();
  }
}
