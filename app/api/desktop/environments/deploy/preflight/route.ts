import { readDatabaseChangeEvidence, type LastDeploymentRepo } from "@/lib/releaseops/databaseChangeEvidence";
import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
/**
 * Read-only deployment readiness check. It resolves the same tenant-scoped
 * GitHub token and runs the same live policy guard as the write route, but
 * never dispatches a workflow or creates a deployment record.
 */

import { verifyImageWorkflowAtCommit } from "@/lib/releaseops/imageWorkflowVerification";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { checkLegacyEcsPromotionRequirement, evaluateDeploymentPolicy, type DeploymentPolicyRepo } from "@/lib/releaseops/deploymentPolicyGuard";
import { resolveGitReference } from "@/lib/connectors/github/githubWriteClient";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/environments/deploy/preflight",
    allowApiKey: false,
    requiredCapability: "deploy:execute",
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as {
    repositoryFullName?: unknown;
    environmentId?: unknown;
    sourceRef?: unknown;
    sourceKind?: unknown;
    pullRequestNumber?: unknown;
    promotedFromExecutionId?: unknown;
    emergencyBypass?: unknown;
    bypassReason?: unknown;
  } | null;
  const repositoryFullName = typeof body?.repositoryFullName === "string" ? body.repositoryFullName.trim() : "";
  const environmentId = typeof body?.environmentId === "string" ? body.environmentId : "";
  const sourceRef = typeof body?.sourceRef === "string" ? body.sourceRef.trim() : "";
  const sourceKind = body?.sourceKind === "branch" || body?.sourceKind === "tag" ? body.sourceKind : null;
  const pullRequestNumber = typeof body?.pullRequestNumber === "number" ? body.pullRequestNumber : undefined;
  const promotedFromExecutionId = typeof body?.promotedFromExecutionId === "string" ? body.promotedFromExecutionId.trim() || undefined : undefined;
  const emergencyBypass = body?.emergencyBypass === true;
  const bypassReason = typeof body?.bypassReason === "string" ? body.bypassReason.trim() : "";
  if (!repositoryFullName || !environmentId || !sourceRef || !sourceKind
    || (body?.pullRequestNumber !== undefined && (!Number.isInteger(pullRequestNumber) || (pullRequestNumber ?? 0) <= 0))) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  }

  const parsed = parseRepositoryFullName(repositoryFullName);
  if (!parsed) return NextResponse.json({ ok: false, error: "invalid_repository_full_name" }, { status: 400 });
  const organizationId = String(session.organizationId);
  const [environment, target, serviceTarget] = await Promise.all([
    prisma.environment.findUnique({ where: { id: environmentId } }),
    prisma.deploymentTarget.findUnique({ where: { environmentId } }),
    Promise.resolve().then(() => prisma.serviceDeploymentTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName } } })).catch(() => null),
  ]);
  const imageTarget = serviceTarget && serviceTarget.organizationId === organizationId ? serviceTarget : null;
  if (!environment || environment.organizationId !== organizationId) {
    return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  }
  if (!imageTarget && (!target || target.organizationId !== organizationId)) {
    return NextResponse.json({ ok: false, error: "deployment_target_not_configured" }, { status: 409 });
  }
  if (emergencyBypass) {
    if (environment.tier !== "prod") {
      return NextResponse.json({ ok: false, error: "production_bypass_only" }, { status: 400 });
    }
    if (!session.capabilities.includes("deploy:production_bypass")) {
      return NextResponse.json({ ok: false, error: "production_bypass_forbidden" }, { status: 403 });
    }
    if (bypassReason.length < 20) {
      return NextResponse.json({ ok: false, error: "production_bypass_reason_required" }, { status: 400 });
    }
  }

  const token = await resolveTenantScopedToken(organizationId, parsed);
  if (!token.ok) return NextResponse.json({ ok: false, error: token.error }, { status: 409 });
  if (promotedFromExecutionId && !imageTarget) return NextResponse.json({ ok: false, error: "branch_policy_promotion_artifact_unverified" }, { status: 409 });
  let artifactDigest: string | null = null;
  if (imageTarget) {
    const reference = await resolveGitReference({ owner: parsed.owner, repo: parsed.repo, ref: sourceRef, kind: sourceKind, installationToken: token.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    const reported = await prisma.deploymentCheckResult.findFirst({ where: { organizationId, releaseRef: reference.data.commitSha, status: "passed", artifactDigest: { not: null } }, orderBy: { reportedAt: "desc" }, select: { artifactDigest: true } }).catch(() => null);
    if (!reported?.artifactDigest) return NextResponse.json({ ok: false, error: "artifact_digest_required", commitSha: reference.data.commitSha }, { status: 409 });
    artifactDigest = reported.artifactDigest;
    const workflow = await verifyImageWorkflowAtCommit({ owner: parsed.owner, repo: parsed.repo, commitSha: reference.data.commitSha, installationToken: token.token });
    if (!workflow.ok) return NextResponse.json({ ok: false, error: workflow.error }, { status: workflow.error === "image_workflow_unavailable" ? 503 : 409 });
  }

  if (emergencyBypass) {
    const promotion = await checkLegacyEcsPromotionRequirement(prisma as unknown as DeploymentPolicyRepo, {organizationId,environmentId,owner:parsed.owner,repo:parsed.repo,sourceRefs:[sourceRef]});
    if (!promotion.ok) return NextResponse.json({ok:false,error:promotion.error}, {status:409});
  }

  const decision = emergencyBypass
    ? await resolveGitReference({
        owner: parsed.owner,
        repo: parsed.repo,
        ref: sourceRef,
        kind: sourceKind,
        installationToken: token.token,
      }).then((reference) => reference.ok
        ? { ok: true as const, policyId: null, sourceCommitSha: reference.data.commitSha, pullRequestUrl: null }
        : { ok: false as const, error: reference.error })
    : await evaluateDeploymentPolicy(prisma as unknown as DeploymentPolicyRepo, {
      requestedCapability: imageTarget ? "ecs_image_deploy" : "legacy_ecs_restart",
        ...(artifactDigest ? { artifactDigest } : {}),
        organizationId,
        environmentId,
        owner: parsed.owner,
        repo: parsed.repo,
        sourceRef,
        sourceKind,
        ...(pullRequestNumber !== undefined ? { pullRequestNumber } : {}),
        ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
        ...(environment.tier === "prod" ? { requiredControlSet: "production" as const } : {}),
        installationToken: token.token,
      });
  if (!decision.ok) {
    return NextResponse.json({ ok: false, error: decision.error, policyId: decision.policyId ?? null }, { status: 409 });
  }

  // Advisory evidence only; it never changes readiness.
  const databaseChanges = await readDatabaseChangeEvidence(prisma as unknown as LastDeploymentRepo, { organizationId, environmentId, owner: parsed.owner, repo: parsed.repo, commitSha: decision.sourceCommitSha, installationToken: token.token });

  return NextResponse.json({
    ok: true,
    data: {
      ready: true,
      databaseChanges,
      deployMode: imageTarget ? "image" : "restart",
      ...(artifactDigest ? { artifactDigest } : {}),
      evidence: deploymentEvidence("service_restart"),
      policyId: decision.policyId,
      sourceCommitSha: decision.sourceCommitSha,
      pullRequestUrl: decision.pullRequestUrl,
      governanceMode: emergencyBypass ? "emergency_bypass" : "policy_enforced",
    },
  });
}
