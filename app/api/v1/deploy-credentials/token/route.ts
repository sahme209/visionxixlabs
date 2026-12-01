/**
 * POST /api/v1/deploy-credentials/token — a short-lived OpenID Connect token a pipeline exchanges for
 * cloud credentials (AWS AssumeRoleWithWebIdentity, Azure federated credential, GCP workload identity).
 * Body: { environment: "<slug>", audience?: "sts.amazonaws.com", deploymentId?, workflowRunId? }
 *
 * V19 refuses while the environment is frozen, outside its change window, its tenant is archived or
 * (production) its error budget is spent, so a freeze binds every script, person and AI agent that
 * reaches the cloud through this role, not only V19's own deploy button. In an environment tagged
 * `credentials:governed`, a token is issued only for a V19 deployment of that environment that is
 * running now (its gates were checked when it was dispatched), with a subject ending `:governed`.
 *
 * Auth: Bearer API key with an explicit `deploy:request` (or `deploy:*`) scope; `*` is not enough.
 * Every issue and refusal is audited.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { changeWindowGate } from "@/lib/releaseops/releaseGates";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { buildClaims, credentialsGoverned, DEFAULT_AUDIENCE, matchRunningDeployment, MAX_DEPLOYMENT_AGE_MS } from "@/lib/credentials/deployToken";
import { signDeployToken } from "@/lib/credentials/credentialSigner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({
  environment: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  audience: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9:/._-]+$/).optional(),
  deploymentId: z.string().trim().min(1).max(100).optional(),
  workflowRunId: z.string().regex(/^[1-9][0-9]{0,19}$/).optional(),
}).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "POST /api/v1/deploy-credentials/token");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const body = await readJson(req, 4 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const b = parsed.data;
  const organizationId = auth.organizationId;

  const actor = await resolveApiKeyDeployActor(organizationId, auth.apiKeyId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const environment = await prisma.environment.findFirst({ where: { organizationId, slug: b.environment }, select: { id: true, slug: true, tier: true, tags: true, changeWindowRuleJson: true } }).catch(() => undefined);
  if (environment === undefined) return NextResponse.json({ ok: false, error: "environments_unavailable" }, { status: 503, headers: noStore });
  if (!environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });

  const userId = actor.actor.userId;
  const audit = (outcome: "ok" | "rejected", summary: string, detail: Record<string, unknown>) =>
    appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: outcome === "ok" ? "deploy_credentials.issued" : "deploy_credentials.refused", subjectKind: "environment", subjectId: environment.id, outcome, summary, actorUserId: userId, detailJson: { apiKeyId: auth.apiKeyId, environment: environment.slug, ...detail } }).catch(() => false);
  const refuse = async (status: number, payload: { error: string } & Record<string, unknown>) => {
    await audit("rejected", `Refused deploy credentials for ${environment.slug}: ${payload.error}`, payload);
    return NextResponse.json({ ok: false, ...payload }, { status, headers: noStore });
  };

  const now = new Date();
  const archived = await archivedTenantOf(organizationId, environment.tags).catch(() => undefined);
  if (archived === undefined) return NextResponse.json({ ok: false, error: "tenants_unavailable" }, { status: 503, headers: noStore });
  if (archived) return refuse(409, { error: "tenant_archived", tenant: archived });

  const governed = credentialsGoverned(environment.tags);
  let deployment: { id: string; repositoryFullName: string } | undefined;
  if (governed) {
    // Only a V19 deployment running now may reach this environment; its gates were checked at dispatch.
    const rows = await prisma.deploymentExecution.findMany({ where: { organizationId, environmentId: environment.id, status: { in: ["reserved", "queued", "in_progress"] }, createdAt: { gte: new Date(now.getTime() - MAX_DEPLOYMENT_AGE_MS) } }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, status: true, workflowRunId: true, createdAt: true, repositoryFullName: true } }).catch(() => undefined);
    if (rows === undefined) return NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503, headers: noStore });
    const match = matchRunningDeployment({ deployments: rows, deploymentId: b.deploymentId, workflowRunId: b.workflowRunId, now });
    if (!match.ok) return refuse(409, { error: match.error, message: "This environment only issues credentials to a V19 deployment that is running now. Start the deployment through V19 and pass its deploymentId or the workflow run id." });
    deployment = match.deployment;
  } else {
    const windowGate = changeWindowGate(environment.changeWindowRuleJson, now);
    if (!windowGate.ok) return refuse(409, windowGate as { error: string } & Record<string, unknown>);
    if (environment.tier === "prod") {
      const budget = await readErrorBudget(organizationId, environment, now);
      if (budget === undefined) return NextResponse.json({ ok: false, error: "slo_storage_unavailable" }, { status: 503, headers: noStore });
      if (budget && budget.policy.gate && budget.evaluation.verdict === "exhausted") return refuse(409, { error: "error_budget_exhausted", services: budget.evaluation.exhausted });
    }
  }

  const claims = buildClaims({ organizationId, environmentSlug: environment.slug, tier: String(environment.tier), governed, audience: b.audience ?? DEFAULT_AUDIENCE, actorUserId: userId, repository: deployment?.repositoryFullName, deploymentId: deployment?.id, now, jti: randomUUID() });
  const token = await signDeployToken(claims).catch(() => undefined);
  if (token === undefined) return NextResponse.json({ ok: false, error: "credential_issuer_unavailable" }, { status: 503, headers: noStore });
  if (token === null) return NextResponse.json({ ok: false, error: "credential_issuer_not_configured" }, { status: 503, headers: noStore });
  await audit("ok", `Issued deploy credentials for ${environment.slug} (${claims.sub})`, { subject: claims.sub, audience: claims.aud, jti: claims.jti, expiresAt: new Date(claims.exp * 1000).toISOString(), ...(deployment ? { deploymentId: deployment.id } : {}) });
  return NextResponse.json({ ok: true, data: { token, expiresAt: new Date(claims.exp * 1000).toISOString(), subject: claims.sub, audience: claims.aud, issuer: claims.iss, ...(deployment ? { deploymentId: deployment.id } : {}) } }, { headers: noStore });
}
