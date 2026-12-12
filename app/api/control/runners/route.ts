/**
 * GET  /api/control/runners   The workspace's servers that can run test jobs, recent jobs, and flaky tests of the last 30 days.
 * POST /api/control/runners   (same origin)
 *   set_ci  { serverId, enabled, cpus, memoryMb, scope? }   owners and admins: switch a server on for test jobs
 *           (scope "all" or "newest_main"; left out keeps the current one)
 *   cancel  { jobId }                                roles that may apply changes
 *   rerun   { jobId }                                roles that may apply changes: test a finished job's commit again
 *   set_agent_runs { serverId, enabled }            owners and admins: let the V19 Agent run commands on this server
 *   cancel_agent_run { runId }                      roles that may apply changes
 *   cancel_deploy { jobId }                         roles that may apply changes: stop a governed deploy on a V19 Runner
 *   decide_deploy { jobId, decision }               roles that may apply changes: answer a paused deploy (retry | skip | stop)
 *   deploy_log { jobId }                            any member: the end of one runner deploy's log (masked)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { cleanFacts, serverHealth } from "@/lib/hosting/hostingKernel";
import { CI_SCOPES, ciScopeOf, flakyVerdict, validRunnerLimits, type CiScope } from "@/lib/ci/ciKernel";
import { cancelCiJob, rerunCiJob } from "@/lib/ci/ciJobs";
import { readFlakyReport } from "@/lib/ci/flakyReportServer";
import { readSlowStepReport } from "@/lib/ci/stepTrendServer";
import { cancelSandboxRun, listSandboxRuns } from "@/lib/agentSandbox/sandboxStore";
import { isSandboxRunId } from "@/lib/agentSandbox/sandboxKernel";
import { cancelRunnerDeploy, decideRunnerDeploy, listRunnerDeploys, readRunnerDeployLog } from "@/lib/runnerDeploy/runnerDeployStore";
import { isRunnerDeployJobId } from "@/lib/runnerDeploy/runnerDeployKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return {
    organizationId: String(c.organizationId),
    userId: String(c.userId),
    isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }),
    canApply: c.roles.some((role) => hasPermission(role as OrgRole, "actions:apply")),
  };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const [servers, jobs, agentRuns, deploys] = await Promise.all([
      prisma.hostingServer.findMany({ where: { organizationId: ctx.organizationId, status: { in: ["active", "pending"] } }, orderBy: { createdAt: "asc" }, take: 40, select: { id: true, name: true, status: true, facts: true, lastSeenAt: true, ciEnabled: true, ciCpus: true, ciMemoryMb: true, ciScope: true, agentRunsEnabled: true } }),
      prisma.ciJob.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, owner: true, name: true, commitSha: true, ref: true, prNumber: true, event: true, status: true, serverId: true, createdAt: true, claimedAt: true, finishedAt: true, durationMs: true, reason: true, statusPosted: true, githubDurationMs: true, githubWorkflow: true, attempt: true, attempts: true } }),
      listSandboxRuns(ctx.organizationId).catch(() => []),
      // Best-effort: unreadable is null and the page says so, never an empty list.
      listRunnerDeploys(ctx.organizationId).catch(() => null),
    ]);
    // Best-effort: an unreadable report is null and the page says so, never an empty report.
    const [flaky, slowSteps] = await Promise.all([readFlakyReport(ctx.organizationId).catch(() => null), readSlowStepReport(ctx.organizationId).catch(() => null)]);
    const now = new Date();
    return NextResponse.json({
      ok: true,
      data: {
        canManage: ctx.isAdmin,
        canCancel: ctx.canApply,
        servers: servers.map((s) => ({ id: s.id, name: s.name, health: serverHealth(s.status, s.lastSeenAt, now), facts: cleanFacts(s.facts), ciEnabled: s.ciEnabled, ciCpus: s.ciCpus, ciMemoryMb: s.ciMemoryMb, ciScope: ciScopeOf(s.ciScope), agentRunsEnabled: s.agentRunsEnabled })),
        // Earlier attempts stay on the job page; the list only needs the attempt number and whether it was flaky.
        jobs: jobs.map(({ attempts, ...job }) => ({ ...job, flaky: flakyVerdict({ ...job, attempts }) })),
        flakyReport: flaky,
        slowSteps,
        deploys,
        agentRuns: agentRuns.map((run) => ({ id: run.id, repository: run.repository, branch: run.branch, commitSha: run.commitSha, status: run.status, reason: run.reason, createdAt: run.createdAt, finishedAt: run.finishedAt, durationMs: run.durationMs, commands: run.commands })),
      },
    }, { headers: noStore });
  } catch {
    return fail("ci_unavailable", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  try {
    if (body?.action === "set_ci") {
      if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
      const serverId = typeof body.serverId === "string" ? body.serverId : "";
      const limits = validRunnerLimits(body.cpus, body.memoryMb);
      if (!serverId || typeof body.enabled !== "boolean" || !limits) return fail("invalid_payload", 400);
      if (body.scope !== undefined && !CI_SCOPES.includes(body.scope as CiScope)) return fail("invalid_payload", 400);
      const scope = body.scope as CiScope | undefined;
      const updated = await prisma.hostingServer.updateMany({ where: { id: serverId, organizationId: ctx.organizationId, status: { in: ["active", "pending"] } }, data: { ciEnabled: body.enabled, ciCpus: limits.cpus, ciMemoryMb: limits.memoryMb, ...(scope ? { ciScope: scope } : {}), ...(body.enabled ? {} : { agentRunsEnabled: false }) } });
      if (updated.count !== 1) return fail("server_not_found", 404);
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "ci.runner_configured", subjectKind: "hosting_server", subjectId: serverId, summary: `${body.enabled ? "Switched on" : "Switched off"} test jobs on a server (${limits.cpus} CPU, ${limits.memoryMb} MB${scope ? `, ${scope === "newest_main" ? "newest commit on the main branch only" : "pull requests and the main branch"}` : ""})`, actorUserId: ctx.userId }).catch(() => undefined);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    if (body?.action === "set_agent_runs") {
      if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
      const serverId = typeof body.serverId === "string" ? body.serverId : "";
      if (!serverId || typeof body.enabled !== "boolean") return fail("invalid_payload", 400);
      // Agent runs use the test-job container, so the server must already run test jobs.
      const updated = await prisma.hostingServer.updateMany({ where: { id: serverId, organizationId: ctx.organizationId, status: { in: ["active", "pending"] }, ...(body.enabled ? { ciEnabled: true } : {}) }, data: { agentRunsEnabled: body.enabled } });
      if (updated.count !== 1) return fail(body.enabled ? "test_jobs_required" : "server_not_found", body.enabled ? 409 : 404);
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "agent_sandbox.server_configured", subjectKind: "hosting_server", subjectId: serverId, summary: `${body.enabled ? "Allowed" : "Stopped allowing"} the V19 Agent to run commands on a server`, actorUserId: ctx.userId }).catch(() => undefined);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    if (body?.action === "cancel_deploy") {
      if (!ctx.canApply) return fail("forbidden_role", 403);
      if (!isRunnerDeployJobId(body.jobId)) return fail("invalid_payload", 400);
      const result = await cancelRunnerDeploy(ctx.organizationId, body.jobId, ctx.userId);
      if (!result.ok) return fail(result.error, result.error === "job_not_found" ? 404 : 409);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    if (body?.action === "decide_deploy") {
      if (!ctx.canApply) return fail("forbidden_role", 403);
      const decision = body.decision === "retry" || body.decision === "skip" || body.decision === "stop" ? body.decision : null;
      if (typeof body.jobId !== "string" || !isRunnerDeployJobId(body.jobId) || !decision) return fail("invalid_payload", 400);
      const result = await decideRunnerDeploy(ctx.organizationId, body.jobId, decision, ctx.userId);
      if (!result.ok) return NextResponse.json({ ok: false, error: result.error, message: result.message }, { status: result.error === "job_not_found" ? 404 : 409, headers: noStore });
      return NextResponse.json({ ok: true, data: { sentence: result.sentence } }, { headers: noStore });
    }
    if (body?.action === "deploy_log") {
      if (!isRunnerDeployJobId(body.jobId)) return fail("invalid_payload", 400);
      const log = await readRunnerDeployLog(ctx.organizationId, body.jobId);
      if (log === null) return fail("job_not_found", 404);
      return NextResponse.json({ ok: true, data: { log: log.slice(-60_000) } }, { headers: noStore });
    }
    if (body?.action === "cancel_agent_run") {
      if (!ctx.canApply) return fail("forbidden_role", 403);
      if (!isSandboxRunId(body.runId)) return fail("invalid_payload", 400);
      const result = await cancelSandboxRun(ctx.organizationId, body.runId, ctx.userId);
      if (!result.ok) return fail(result.error, result.error === "job_not_found" ? 404 : 409);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    if (body?.action === "cancel") {
      if (!ctx.canApply) return fail("forbidden_role", 403);
      const jobId = typeof body.jobId === "string" ? body.jobId : "";
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) return fail("invalid_payload", 400);
      const result = await cancelCiJob(ctx.organizationId, jobId, ctx.userId);
      if (!result.ok) return fail(result.error, result.error === "job_not_found" ? 404 : 409);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    if (body?.action === "rerun") {
      if (!ctx.canApply) return fail("forbidden_role", 403);
      const jobId = typeof body.jobId === "string" ? body.jobId : "";
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) return fail("invalid_payload", 400);
      const result = await rerunCiJob(ctx.organizationId, jobId, ctx.userId);
      if (!result.ok) return fail(result.error, result.error === "job_not_found" ? 404 : 409);
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    return fail("invalid_payload", 400);
  } catch {
    return fail("ci_unavailable", 503);
  }
}
