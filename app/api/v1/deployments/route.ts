/**
 * POST /api/v1/deployments — start a governed deployment from CI, a script or another tool.
 * Body: { repository: "owner/repo", environment: "<slug>", ref?: "main", refKind?: "branch" | "tag",
 *         pullRequestNumber?, promotedFromExecutionId?, changeTicket?, stabilityReason? }
 * Header: Idempotency-Key (8–200 characters). Retrying with the same key returns the same deployment.
 *
 * The key acts as its owner: a current member whose role can deploy. Every gate a person meets in the
 * desktop app applies unchanged (archived tenant, change window and freeze, stability warning, branch
 * policy, signed commits, build-once digest, ring order, deployment checks, change ticket, approvals
 * for exactly this commit, idempotency, plan quota), plus a current-authority check before each GitHub
 * write. The owner can never approve their own key's deployment, and there is no emergency bypass by API.
 *
 * Auth: Bearer API key with an explicit `deploy:request` (or `deploy:*`) scope; `*` is not enough.
 *
 * GET /api/v1/deployments?tag=release:2.4&environment=<slug>&limit=20 — the most recent deployments
 * carrying a tag (newest first, at most 100), to find every deployment of a release or hotfix.
 * Auth: `deploy:annotate`.
 */
import { emailApprovalRequest } from "@/lib/releaseops/releaseEmailNotificationsServer";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { createApiKeyGithubWriteGuard, hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";
import { APPROVAL_VALID_HOURS, approverGroupFor } from "@/lib/releaseops/deployApprovals";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import type { InstallationRepo } from "@/lib/connectors/github/resolveTenantScopedToken";
import { normalizeTags, readTags } from "@/lib/releaseops/deploymentAnnotations";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({
  repository: z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/),
  environment: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  ref: z.string().trim().min(1).max(250).optional(),
  refKind: z.enum(["branch", "tag"]).optional(),
  pullRequestNumber: z.number().int().positive().optional(),
  promotedFromExecutionId: z.string().trim().min(1).max(100).optional(),
  changeTicket: z.string().trim().min(3).max(40).optional(),
  stabilityReason: z.string().trim().min(10).max(500).optional(),
}).strict();

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:annotate", "GET /api/v1/deployments");
  if (auth instanceof NextResponse) return auth;
  const params = req.nextUrl.searchParams;
  const tag = normalizeTags([params.get("tag") ?? ""]);
  if (!tag.ok) return NextResponse.json({ ok: false, error: "invalid_query", detail: "tag is required: 1–64 characters of a-z 0-9 _ . : / -" }, { status: 422, headers: noStore });
  const slug = params.get("environment");
  if (slug !== null && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return NextResponse.json({ ok: false, error: "invalid_query", detail: "environment is an environment slug" }, { status: 422, headers: noStore });
  const limitRaw = Number(params.get("limit") ?? 20);
  const limit = Number.isInteger(limitRaw) && limitRaw >= 1 ? Math.min(limitRaw, 100) : 20;
  try {
    let environmentId: string | undefined;
    if (slug) {
      const env = await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug }, select: { id: true } });
      if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
      environmentId = env.id;
    }
    const rows = await prisma.deploymentExecution.findMany({
      where: { organizationId: auth.organizationId, tags: { has: tag.value[0] }, ...(environmentId ? { environmentId } : {}) },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { id: true, environmentId: true, repositoryFullName: true, sourceRef: true, sourceCommitSha: true, status: true, conclusion: true, tags: true, createdAt: true, completedAt: true },
    });
    return NextResponse.json({ ok: true, data: rows.map((r) => ({ ...r, tags: readTags(r.tags), createdAt: r.createdAt.toISOString(), completedAt: r.completedAt?.toISOString() ?? null })) }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "POST /api/v1/deployments");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const body = await readJson(req, 8 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const b = parsed.data;
  // Say which rule a key breaks instead of reporting a present-but-short key as missing.
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!idempotencyKey) return NextResponse.json({ ok: false, error: "idempotency_key_required", message: "Send an Idempotency-Key header (8 to 200 characters), stable per pipeline run." }, { status: 400, headers: noStore });
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) return NextResponse.json({ ok: false, error: "idempotency_key_invalid", message: `Idempotency-Key must be 8 to 200 characters; this one is ${idempotencyKey.length}.`, minLength: 8, maxLength: 200 }, { status: 400, headers: noStore });

  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const environment = await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug: b.environment }, select: { id: true } }).catch(() => undefined);
  if (environment === undefined) return NextResponse.json({ ok: false, error: "environments_unavailable" }, { status: 503, headers: noStore });
  if (!environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });

  // Hand the shared gate path exactly the fields a person could send, never the bypass ones.
  const forwarded = new Request(req.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(req.headers.get("idempotency-key") ? { "idempotency-key": req.headers.get("idempotency-key")! } : {}) },
    signal: req.signal,
    body: JSON.stringify({
      repositoryFullName: b.repository, environmentId: environment.id, sourceRef: b.ref ?? "main", sourceKind: b.refKind ?? "branch",
      ...(b.pullRequestNumber !== undefined ? { pullRequestNumber: b.pullRequestNumber } : {}),
      ...(b.promotedFromExecutionId ? { promotedFromExecutionId: b.promotedFromExecutionId } : {}),
      ...(b.changeTicket ? { changeTicket: b.changeTicket } : {}),
      ...(b.stabilityReason ? { stabilityReason: b.stabilityReason } : {}),
    }),
  });
  const inner = forwarded as unknown as NextRequest;
  const response = await runGovernedDeploy(inner, actor.actor, (profile) => createApiKeyGithubWriteGuard(inner, { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, userId: actor.actor.userId }, prisma as unknown as GovernanceEnrollmentMetadataRepo & InstallationRepo, profile));
  response.headers.set("Cache-Control", "private, no-store");
  if (response.status !== 409) return response;
  // An approval is needed for this exact commit: ask for it in the owner's name, so the pipeline can
  // wait and retry with the same Idempotency-Key once people approve in the cockpit.
  const refusal = await response.clone().json().catch(() => null) as { error?: string; commitSha?: string; requiredApprovals?: number } | null;
  if (refusal?.error !== "deploy_approval_required" || !refusal.commitSha || !refusal.requiredApprovals) return response;
  const approvalRequestId = await requestDeployApproval({ organizationId: auth.organizationId, environmentId: environment.id, repositoryFullName: b.repository, commitSha: refusal.commitSha, requiredApprovals: refusal.requiredApprovals, userId: actor.actor.userId, apiKeyId: auth.apiKeyId, ref: b.ref ?? "main" });
  return NextResponse.json({ ...refusal, ok: false, approvalRequestId }, { status: 409, headers: noStore });
}

/** Reuse this owner's open request for the commit, or open one (best-effort: null when it can't). */
async function requestDeployApproval(i: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; requiredApprovals: number; userId: string; apiKeyId: string; ref: string }): Promise<string | null> {
  try {
    const subject = { organizationId: i.organizationId, environmentId: i.environmentId, repositoryFullName: i.repositoryFullName, commitSha: i.commitSha, requestedBy: i.userId, kind: "deploy" };
    const existing = await prisma.deployApprovalRequest.findFirst({ where: { ...subject, status: "pending", expiresAt: { gt: new Date() } }, select: { id: true } });
    if (existing) return existing.id;
    const approverGroupId = await approverGroupFor(i.organizationId, i.environmentId);
    const created = await prisma.deployApprovalRequest.create({ data: { organizationId: i.organizationId, environmentId: i.environmentId, repositoryFullName: i.repositoryFullName, commitSha: i.commitSha, reason: `Deployment of ${i.repositoryFullName}@${i.ref} requested from CI with API key ${i.apiKeyId}`, requestedBy: i.userId, requiredApprovals: i.requiredApprovals, approverGroupId, expiresAt: new Date(Date.now() + APPROVAL_VALID_HOURS * 3_600_000) }, select: { id: true } });
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: i.organizationId, kind: "deploy_approval.requested", subjectKind: "environment", subjectId: i.environmentId, summary: `Requested approval to deploy ${i.repositoryFullName}@${i.commitSha.slice(0, 12)} from CI (API key ${i.apiKeyId})`, actorUserId: i.userId }); } catch { /* best-effort */ }
    await emailApprovalRequest({ id: created.id, organizationId: i.organizationId, environmentId: i.environmentId, repositoryFullName: i.repositoryFullName, commitSha: i.commitSha, reason: `Deployment of ${i.repositoryFullName}@${i.ref} requested from CI with API key ${i.apiKeyId}`, requestedBy: i.userId, approverGroupId: approverGroupId ?? null }).catch(() => undefined);
    return created.id;
  } catch {
    return null;
  }
}
