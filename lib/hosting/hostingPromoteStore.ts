import "server-only";
/**
 * Promote and redeploy from the terminal (IO): POST /api/v1/hosting/apps/{app}/releases, which `vxl host promote`
 * and `vxl host redeploy` call with a `deploy:request` key. Kernel: hostingPromote.ts.
 *
 * Plans the release from what each environment runs now, then hands exactly the fields a person could send from the
 * cockpit's Deploy and Promote buttons to the shared governed deploy, acting as the key's owner. Every gate applies;
 * the emergency bypass and the production guard's fix forward never come from a key. When people must approve this
 * exact commit, the approval is asked for in the owner's name and the same Idempotency-Key picks the deploy up once
 * they have.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";
import { createApiKeyGithubWriteGuard, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { requestApiKeyDeployApproval } from "@/lib/releaseops/apiKeyDeployApproval";
import type { GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import type { InstallationRepo } from "@/lib/connectors/github/resolveTenantScopedToken";
import { REF_RE } from "@/lib/hosting/hostingApi";
import { gateRefusalSentence, orderEnvironments, planRefusalSentence, planRelease, type EnvStanding, type ReleaseAsk, type ReleasePlan } from "@/lib/hosting/hostingPromote";

export type StartReleaseResult =
  | { ok: true; status: 200; body: { kind: ReleasePlan["kind"]; environment: string; ref: string; commitSha: string | null; executionId: string | null; releaseId: string | null; fromEnvironment: string | null; message: string } }
  | { ok: false; status: number; body: Record<string, unknown> };

/** Each environment the app runs in, with the release serving it now (healthy and not mid gradual rollout). */
export async function appStandings(organizationId: string, appId: string): Promise<EnvStanding[]> {
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId }, select: { id: true, environmentId: true } });
  if (!targets.length) return [];
  const [envs, live] = await Promise.all([
    prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, slug: true, tier: true } }),
    Promise.all(targets.map((t) => prisma.hostingRollout.findFirst({
      where: { organizationId, targetId: t.id, kind: "release", status: "healthy", OR: [{ canaryState: null }, { canaryState: { not: "running" } }] },
      orderBy: { createdAt: "desc" }, select: { id: true, executionId: true, commitSha: true, branch: true },
    }))),
  ]);
  return orderEnvironments(targets.flatMap((t, i) => {
    const env = envs.find((e) => e.id === t.environmentId);
    if (!env) return [];
    const r = live[i];
    return [{ id: env.id, slug: env.slug, name: env.name, tier: env.tier ?? "dev", live: r ? { releaseId: r.id, executionId: r.executionId, commitSha: r.commitSha, branch: r.branch } : null }];
  }));
}

export async function startHostingRelease(opts: {
  organizationId: string; apiKeyId: string; appRef: string; ask: ReleaseAsk; changeTicket?: string; idempotencyKey: string; request: NextRequest;
}): Promise<StartReleaseResult> {
  const { organizationId, apiKeyId } = opts;
  if (!REF_RE.test(opts.appRef)) return { ok: false, status: 404, body: { error: "app_not_found" } };
  const app = await prisma.hostingApp.findFirst({ where: { organizationId, OR: [{ slug: opts.appRef.toLowerCase() }, { id: opts.appRef }] }, select: { id: true, slug: true, repositoryFullName: true } });
  if (!app) return { ok: false, status: 404, body: { error: "app_not_found" } };
  const planned = planRelease(await appStandings(organizationId, app.id), opts.ask);
  if (!planned.ok) {
    const status = planned.error === "environment_not_found" || planned.error === "source_environment_not_found" ? 404 : planned.error === "environment_required" ? 422 : 409;
    return { ok: false, status, body: { error: planned.error, message: planRefusalSentence(planned.error, planned.environment, planned.commitSha) } };
  }
  const plan = planned.plan;
  const actor = await resolveApiKeyDeployActor(organizationId, apiKeyId);
  if (!actor.ok) return { ok: false, status: actor.status, body: { error: actor.error } };

  // Exactly the fields the cockpit's Deploy and Promote buttons send; never a bypass or a fix-forward reason.
  const inner = new Request(opts.request.url, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": opts.idempotencyKey },
    signal: opts.request.signal,
    body: JSON.stringify({
      repositoryFullName: app.repositoryFullName, environmentId: plan.environmentId, sourceRef: plan.ref, sourceKind: "branch",
      ...(plan.promotedFromExecutionId ? { promotedFromExecutionId: plan.promotedFromExecutionId } : {}),
      ...(opts.changeTicket ? { changeTicket: opts.changeTicket } : {}),
    }),
  }) as unknown as NextRequest;
  const response = await runGovernedDeploy(inner, actor.actor, (profile) => createApiKeyGithubWriteGuard(inner, { organizationId, apiKeyId, userId: actor.actor.userId }, prisma as unknown as GovernanceEnrollmentMetadataRepo & InstallationRepo, profile));
  const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; commitSha?: string; requiredApprovals?: number; message?: string; data?: { execution?: { id?: unknown; sourceCommitSha?: unknown } | null } } | null;

  if (response.ok && body?.ok) {
    const executionId = typeof body.data?.execution?.id === "string" ? body.data.execution.id : null;
    const rollout = executionId ? await prisma.hostingRollout.findFirst({ where: { organizationId, executionId }, select: { id: true, commitSha: true } }).catch(() => null) : null;
    const commitSha = rollout?.commitSha ?? (typeof body.data?.execution?.sourceCommitSha === "string" ? body.data.execution.sourceCommitSha : plan.commitSha ?? null);
    const short = commitSha ? ` (${commitSha.slice(0, 7)})` : "";
    const message = plan.kind === "promote"
      ? `Promoting ${plan.ref}${short} from ${plan.fromName} to ${plan.environmentName}. Traffic moves only after the health check passes.`
      : `Deploying ${plan.ref}${short} to ${plan.environmentName}. Traffic moves only after the health check passes.`;
    return { ok: true, status: 200, body: { kind: plan.kind, environment: plan.environmentName, ref: plan.ref, commitSha, executionId, releaseId: rollout?.id ?? null, fromEnvironment: plan.fromName ?? null, message } };
  }

  const code = typeof body?.error === "string" ? body.error : "deploy_refused";
  const facts = { commitSha: body?.commitSha, requiredApprovals: body?.requiredApprovals };
  const message = gateRefusalSentence(code, plan, facts) ?? (typeof body?.message === "string" ? body.message : null);
  const extra: Record<string, unknown> = {};
  if (code === "deploy_approval_required" && body?.commitSha && body.requiredApprovals) {
    extra.approvalRequestId = await requestApiKeyDeployApproval({
      organizationId, environmentId: plan.environmentId, repositoryFullName: app.repositoryFullName, commitSha: body.commitSha, requiredApprovals: body.requiredApprovals,
      userId: actor.actor.userId, apiKeyId, ref: plan.ref, via: `from the terminal (vxl host ${plan.kind})`,
    });
  }
  return { ok: false, status: response.status, body: { ...(body ?? {}), ok: false, error: code, ...(message ? { message } : {}), ...extra } };
}

export function releaseResponse(result: StartReleaseResult, headers: HeadersInit): NextResponse {
  return result.ok
    ? NextResponse.json({ ok: true, data: result.body }, { headers })
    : NextResponse.json({ ok: false, ...result.body }, { status: result.status, headers });
}
