/**
 * Native progressive delivery (canary and blue-green with metric checks).
 *
 * POST /api/v1/deployments/{id}/rollout — the deploy workflow reports the metrics it reads for the new
 *      version (`candidate`) and the running one (`baseline`): { candidate: { requests, errors, p95Ms? },
 *      baseline?: {...} }. V19 answers what to do now: wait, advance to `weight`%, promote, roll back, or
 *      paused. The workflow moves traffic only to the weight V19 returns. Every answer is recorded.
 * GET  /api/v1/deployments/{id}/rollout — the rollout's policy, current state and every decision.
 *
 * Only for environments tagged rollout:canary or rollout:blue-green, and only while the deployment runs.
 * Auth: Bearer API key with `deploy:outputs` (the key V19's templates already use as V19_OUTPUTS_KEY).
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { decideRolloutStep, manualControlFrom, rolloutPolicyFromTags, rolloutProgressFrom, startRollout, type RolloutDecision, type RolloutMetrics } from "@/lib/releaseops/progressiveRollout";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const RUNNING = ["reserved", "queued", "in_progress", "tracking_unavailable"];
const MAX_EVENTS = 500;
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });

function readSide(v: unknown): RolloutMetrics["candidate"] | undefined {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1e12;
  if (!ok(o.requests) || !ok(o.errors) || (o.errors as number) > (o.requests as number)) return undefined;
  if (o.p95Ms !== undefined && o.p95Ms !== null && !ok(o.p95Ms)) return undefined;
  return { requests: Math.trunc(o.requests as number), errors: Math.trunc(o.errors as number), ...(typeof o.p95Ms === "number" ? { p95Ms: o.p95Ms } : {}) };
}

async function load(organizationId: string, id: string) {
  const execution = await prisma.deploymentExecution.findFirst({ where: { id, organizationId }, select: { id: true, environmentId: true, status: true, repositoryFullName: true } });
  if (!execution) return null;
  const environment = await prisma.environment.findFirst({ where: { id: execution.environmentId, organizationId }, select: { tags: true, slug: true } });
  return { execution, tags: environment?.tags ?? [] };
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:outputs", "GET /api/v1/deployments/{id}/rollout");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail("deployment_execution_not_found", 404);
  try {
    const found = await load(auth.organizationId, id);
    if (!found) return fail("deployment_execution_not_found", 404);
    const policy = rolloutPolicyFromTags(found.tags);
    const events = await prisma.deploymentRolloutEvent.findMany({ where: { organizationId: auth.organizationId, executionId: id }, orderBy: { createdAt: "asc" }, take: MAX_EVENTS, select: { kind: true, action: true, weight: true, stepIndex: true, reason: true, createdAt: true } });
    return NextResponse.json({ ok: true, data: { id, policy: policy.ok ? policy.policy : null, policyError: policy.ok ? null : policy.error, progress: rolloutProgressFrom(events), events } }, { headers: noStore });
  } catch {
    return fail("rollouts_unavailable", 503);
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:outputs", "POST /api/v1/deployments/{id}/rollout");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail("deployment_execution_not_found", 404);
  const body = await readJson(req, 16 * 1024);
  if (body instanceof NextResponse) return body;
  const value = (typeof body.value === "object" && body.value !== null ? body.value : {}) as Record<string, unknown>;
  const candidate = readSide(value.candidate);
  const baseline = readSide(value.baseline);
  if (candidate === undefined || baseline === undefined) return fail("invalid_metrics", 422, { message: "candidate and baseline are { requests, errors, p95Ms? } with whole, non-negative counts and errors no more than requests." });
  const metrics: RolloutMetrics = { candidate, baseline };
  const organizationId = auth.organizationId;
  try {
    const found = await load(organizationId, id);
    if (!found) return fail("deployment_execution_not_found", 404);
    const policy = rolloutPolicyFromTags(found.tags);
    if (!policy.ok) return fail("rollout_policy_invalid", 409, { message: policy.error });
    if (!policy.policy) return fail("rollout_not_configured", 409, { message: "Tag the environment rollout:canary or rollout:blue-green to let V19 drive its traffic." });
    const rollout = policy.policy;

    // One decision at a time per deployment, so two reports can't both advance a step.
    const decision = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:rollout:${organizationId}:${id}`}, 0))`;
      const events = await tx.deploymentRolloutEvent.findMany({ where: { organizationId, executionId: id }, orderBy: { createdAt: "asc" }, take: MAX_EVENTS, select: { kind: true, action: true, weight: true, stepIndex: true, reason: true, createdAt: true } });
      const progress = rolloutProgressFrom(events);
      // A finished rollout keeps giving its final answer, so a retried request can't restart it.
      if (progress.phase === "finished") return { decision: progress.decision, recorded: false, stepIndex: -1 };
      if (!RUNNING.includes(found.execution.status)) return null;
      const now = new Date();
      // A person may abort, promote or pause before the first report; that still wins.
      const state = progress.phase === "running" ? progress.state : { stepIndex: -1, stepStartedAt: now, manual: manualControlFrom(events) };
      // A canary with no traffic yet has nothing to measure, so it starts with its first slice unless a person holds it.
      const start = state.stepIndex < 0 && state.manual === null ? startRollout(rollout) : null;
      const next: RolloutDecision = start ?? decideRolloutStep(rollout, state, metrics, now);
      const stepIndex = next.action === "advance" ? next.stepIndex : state.stepIndex;
      await tx.deploymentRolloutEvent.create({ data: { organizationId, executionId: id, kind: "decision", action: next.action, weight: next.weight, stepIndex, reason: next.reason.slice(0, 1000), metrics: metrics as object, apiKeyId: auth.apiKeyId } });
      return { decision: next, recorded: true, stepIndex };
    });
    if (!decision) return fail("deployment_finished", 409, { message: "This deployment has finished, so its rollout can't move traffic." });
    // Traffic changes are audited; repeated waits are not, so the audit log stays readable.
    if (decision.recorded && decision.decision.action !== "wait" && decision.decision.action !== "paused") {
      try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "deployment.rollout_step", subjectKind: "deployment_execution", subjectId: id, summary: `Rollout ${decision.decision.action}${decision.decision.action === "advance" ? ` to ${decision.decision.weight}%` : ""}: ${decision.decision.reason}`.slice(0, 500), detailJson: { action: decision.decision.action, weight: decision.decision.weight, stepIndex: decision.stepIndex, strategy: rollout.strategy, repositoryFullName: found.execution.repositoryFullName, metrics } }); } catch { /* best-effort */ }
    }
    return NextResponse.json({ ok: true, data: { ...decision.decision, strategy: rollout.strategy, steps: rollout.steps, waitMinutes: rollout.waitMinutes } }, { headers: noStore });
  } catch {
    return fail("rollouts_unavailable", 503);
  }
}
