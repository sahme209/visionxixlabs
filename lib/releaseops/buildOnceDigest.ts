/**
 * The image digest V19 deploys for a commit: the first digest any build-once check reported for
 * that release (the same reference the check-results API enforces). It must have a passing result,
 * and no passing result may name different bytes; otherwise the deploy is refused.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { DIGEST_PATTERN } from "./artifactDigest";

export type BuildOnceDigest = { ok: true; digest: string } | { ok: false; error: "artifact_digest_required" | "artifact_digest_conflict" | "artifact_digest_unavailable" };

export async function buildOnceDigestFor(organizationId: string, commitSha: string): Promise<BuildOnceDigest> {
  const rows = await Promise.resolve().then(() => prisma.deploymentCheckResult.findMany({
    where: { organizationId, releaseRef: commitSha.toLowerCase(), artifactDigest: { not: null } },
    orderBy: { reportedAt: "asc" }, take: 500, select: { artifactDigest: true, status: true },
  })).catch(() => null);
  if (!rows) return { ok: false, error: "artifact_digest_unavailable" };
  return pickBuildOnceDigest(rows);
}

export function pickBuildOnceDigest(rows: Array<{ artifactDigest: string | null; status: string }>): BuildOnceDigest {
  const reference = rows.find((r) => r.artifactDigest)?.artifactDigest ?? null;
  if (!reference || !DIGEST_PATTERN.test(reference)) return { ok: false, error: "artifact_digest_required" };
  if (rows.some((r) => r.status === "passed" && r.artifactDigest && r.artifactDigest !== reference)) return { ok: false, error: "artifact_digest_conflict" };
  if (!rows.some((r) => r.status === "passed" && r.artifactDigest === reference)) return { ok: false, error: "artifact_digest_required" };
  return { ok: true, digest: reference };
}
