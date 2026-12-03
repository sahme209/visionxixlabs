/**
 * The image digest V19 deploys for a commit: the first digest a passing build-once check reported
 * for that release (the same reference the check-results API enforces). No passing result may name
 * different bytes. When any enabled build-once check in the workspace requires a signer, only
 * results whose Sigstore attestation V19 verified count, whichever check key reported them.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { DIGEST_PATTERN } from "./artifactDigest";

/** What the verified Sigstore attestation says about where the build came from (SLSA provenance when predicateType says so). */
export interface BuildProvenance { signer: string; sourceRepository: string; sourceCommit: string; predicateType: string; slsa: boolean }
export type BuildOnceDigest = { ok: true; digest: string; signed: boolean; provenance?: BuildProvenance } | { ok: false; error: "artifact_digest_required" | "artifact_digest_conflict" | "artifact_digest_unavailable" | "artifact_signature_required" };

/** True when any enabled build-once check in the workspace names a required signer. */
export async function signedBuildsRequired(organizationId: string): Promise<boolean> {
  const checks = await prisma.deploymentCheck.findMany({ where: { organizationId, kind: "artifact_digest", enabled: true }, select: { spec: true }, take: 200 });
  return checks.some((c) => typeof (c.spec as { signerWorkflow?: unknown } | null)?.signerWorkflow === "string");
}

export async function buildOnceDigestFor(organizationId: string, commitSha: string): Promise<BuildOnceDigest> {
  const loaded = await Promise.resolve().then(async () => {
    const [rows, requireSigned] = await Promise.all([
      prisma.deploymentCheckResult.findMany({
        where: { organizationId, releaseRef: commitSha.toLowerCase(), artifactDigest: { not: null } },
        orderBy: { reportedAt: "asc" }, take: 500, select: { artifactDigest: true, status: true, detail: true },
      }),
      signedBuildsRequired(organizationId),
    ]);
    return { rows, requireSigned };
  }).catch(() => null);
  if (!loaded) return { ok: false, error: "artifact_digest_unavailable" };
  return pickBuildOnceDigest(loaded.rows.map((r) => ({ artifactDigest: r.artifactDigest, status: r.status, signed: Boolean((r.detail as { signature?: unknown } | null)?.signature), provenance: provenanceOf(r.detail) })), { requireSigned: loaded.requireSigned });
}

function provenanceOf(detail: unknown): BuildProvenance | undefined {
  const s = (detail as { signature?: Record<string, unknown> } | null)?.signature;
  if (!s || typeof s.signer !== "string" || typeof s.sourceRepository !== "string" || typeof s.sourceCommit !== "string") return undefined;
  const predicateType = typeof s.predicateType === "string" ? s.predicateType : "";
  return { signer: s.signer, sourceRepository: s.sourceRepository, sourceCommit: s.sourceCommit, predicateType, slsa: /^https:\/\/slsa\.dev\/provenance\//.test(predicateType) };
}

export function pickBuildOnceDigest(rows: Array<{ artifactDigest: string | null; status: string; signed?: boolean; provenance?: BuildProvenance }>, options: { requireSigned?: boolean } = {}): BuildOnceDigest {
  const passed = rows.filter((r) => r.status === "passed" && r.artifactDigest);
  const reference = passed[0]?.artifactDigest ?? null;
  if (!reference || !DIGEST_PATTERN.test(reference)) return { ok: false, error: "artifact_digest_required" };
  if (passed.some((r) => r.artifactDigest !== reference)) return { ok: false, error: "artifact_digest_conflict" };
  if (options.requireSigned && !passed.some((r) => r.signed)) return { ok: false, error: "artifact_signature_required" };
  const provenance = passed.find((r) => r.signed && r.provenance)?.provenance;
  return { ok: true, digest: reference, signed: passed.some((r) => r.signed === true), ...(provenance ? { provenance } : {}) };
}
