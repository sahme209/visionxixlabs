/**
 * What a deploy would change in the software bill of materials: the components of the image
 * running in the environment (its last successful image deploy) against the candidate digest.
 * Read-only and advisory; never blocks a deploy.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { signedBuildsRequired } from "@/lib/releaseops/buildOnceDigest";
import { diffSbom, type SbomComponent, type SbomDiff } from "./sbom";

const LIST_CAP = 50;

/** The bill of materials reported with a digest. When signed builds are required, only from a result whose signature V19 verified. */
async function componentsFor(organizationId: string, digest: string, requireSigned: boolean): Promise<SbomComponent[] | null> {
  const rows = await prisma.deploymentCheckResult.findMany({ where: { organizationId, artifactDigest: digest, status: "passed" }, orderBy: { reportedAt: "asc" }, take: 50, select: { detail: true } });
  for (const row of rows) {
    const d = row.detail as { sbom?: unknown; signature?: unknown } | null;
    if (requireSigned && !d?.signature) continue;
    if (Array.isArray(d?.sbom)) return d!.sbom as SbomComponent[];
  }
  return null;
}

export type SbomChange =
  | { status: "ready"; runningDigest: string; added: number; removed: number; changed: number; unchanged: number; detail: Pick<SbomDiff, "added" | "removed" | "changed"> }
  | { status: "first_release" | "not_reported" | "unavailable" };

export async function readSbomChange(input: { organizationId: string; environmentId: string; repositoryFullName: string; candidateDigest: string }): Promise<SbomChange> {
  try {
    const requireSigned = await signedBuildsRequired(input.organizationId);
    const candidate = await componentsFor(input.organizationId, input.candidateDigest, requireSigned);
    if (!candidate) return { status: "not_reported" };
    const running = await prisma.deploymentExecution.findFirst({
      where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, deployMode: "image", status: "completed", conclusion: "success", artifactDigest: { not: null } },
      orderBy: { createdAt: "desc" }, select: { artifactDigest: true },
    });
    if (!running?.artifactDigest) return { status: "first_release" };
    const before = await componentsFor(input.organizationId, running.artifactDigest, requireSigned);
    if (!before) return { status: "not_reported" };
    const d = diffSbom(before, candidate);
    return { status: "ready", runningDigest: running.artifactDigest, added: d.added.length, removed: d.removed.length, changed: d.changed.length, unchanged: d.unchanged, detail: { added: d.added.slice(0, LIST_CAP), removed: d.removed.slice(0, LIST_CAP), changed: d.changed.slice(0, LIST_CAP) } };
  } catch {
    return { status: "unavailable" };
  }
}
