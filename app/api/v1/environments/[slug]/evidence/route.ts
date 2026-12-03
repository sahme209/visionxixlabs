/**
 * GET /api/v1/environments/{slug}/evidence?commit=<40-hex>   (used by `vxl verify`)
 *
 * The release evidence V19 recorded for the latest deployment of a commit to this environment (or the
 * latest deployment when no commit is given): the build-once image digest, the SBOM summary reported
 * with it, the Sigstore provenance/attestation status and the branch policy result. Read-only; only
 * facts V19 already recorded, never a claim that a control passed when its evidence is missing.
 * Auth: Bearer API key with the read-only `audit:read` scope.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { buildOnceDigestFor } from "@/lib/releaseops/buildOnceDigest";
import { readSbomChange } from "@/lib/supplyChain/sbomDiffStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SHA = /^[0-9a-f]{40}$/;

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "audit:read", "GET /api/v1/environments/{slug}/evidence");
  if (auth instanceof NextResponse) return auth;
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return NextResponse.json({ ok: false, error: "invalid_environment" }, { status: 422, headers: noStore });
  const commitParam = req.nextUrl.searchParams.get("commit")?.trim().toLowerCase() ?? "";
  if (commitParam && !SHA.test(commitParam)) return NextResponse.json({ ok: false, error: "invalid_commit", message: "Use the full 40-character commit SHA." }, { status: 422, headers: noStore });
  try {
    const environment = await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug }, select: { id: true, tier: true } });
    if (!environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
    const execution = await prisma.deploymentExecution.findFirst({
      where: { organizationId: auth.organizationId, environmentId: environment.id, ...(commitParam ? { sourceCommitSha: commitParam } : {}) },
      orderBy: { createdAt: "desc" },
      select: { id: true, repositoryFullName: true, sourceRef: true, sourceCommitSha: true, artifactDigest: true, branchPolicyId: true, pullRequestUrl: true, status: true, conclusion: true, createdAt: true },
    });
    const commit = commitParam || execution?.sourceCommitSha?.toLowerCase() || "";
    if (!commit) return NextResponse.json({ ok: false, error: "deployment_not_found", message: "No deployment to this environment is recorded yet." }, { status: 404, headers: noStore });

    const digest = await buildOnceDigestFor(auth.organizationId, commit);
    const artifactDigest = digest.ok ? digest.digest : execution?.artifactDigest ?? null;
    const sbom = artifactDigest && execution
      ? await readSbomChange({ organizationId: auth.organizationId, environmentId: environment.id, repositoryFullName: execution.repositoryFullName.toLowerCase(), candidateDigest: artifactDigest })
      : { status: "not_reported" as const };
    const provenance = !digest.ok
      ? { status: digest.error === "artifact_signature_required" || digest.error === "artifact_digest_conflict" ? "failed" : digest.error === "artifact_digest_unavailable" ? "unavailable" : "not_recorded", reason: digest.error }
      : digest.provenance
        ? { status: digest.provenance.sourceCommit.toLowerCase() === commit ? "verified" : "failed", signer: digest.provenance.signer, sourceRepository: digest.provenance.sourceRepository, sourceCommit: digest.provenance.sourceCommit, predicateType: digest.provenance.predicateType, slsa: digest.provenance.slsa, commitMatches: digest.provenance.sourceCommit.toLowerCase() === commit }
        : { status: digest.signed ? "signed" : "not_signed" };
    return NextResponse.json({ ok: true, data: {
      environment: slug, tier: environment.tier, commit,
      deployment: execution ? { id: execution.id, repository: execution.repositoryFullName, ref: execution.sourceRef, status: execution.status, conclusion: execution.conclusion, createdAt: execution.createdAt.toISOString() } : null,
      buildOnce: digest.ok ? { status: "recorded", digest: digest.digest, signed: digest.signed } : { status: artifactDigest ? "recorded_on_deployment" : "missing", digest: artifactDigest, reason: digest.error },
      sbom: sbom.status === "ready" ? { status: "ready", added: sbom.added, removed: sbom.removed, changed: sbom.changed, unchanged: sbom.unchanged, comparedWith: sbom.runningDigest } : { status: sbom.status },
      provenance,
      branchPolicy: execution ? { status: execution.branchPolicyId ? "enforced" : "none", policyId: execution.branchPolicyId, pullRequestUrl: execution.pullRequestUrl } : { status: "unknown" },
    } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "evidence_unavailable" }, { status: 503, headers: noStore });
  }
}
