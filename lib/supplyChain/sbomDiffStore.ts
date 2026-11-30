/**
 * What a deploy would change in the software bill of materials: the components of the image
 * running in the environment (its last successful image deploy) against the candidate digest.
 * Read-only and advisory; never blocks a deploy.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { diffSbom, type SbomComponent, type SbomDiff } from "./sbom";

const LIST_CAP = 50;

async function componentsFor(organizationId: string, digest: string): Promise<SbomComponent[] | null> {
  const row = await prisma.deploymentCheckResult.findFirst({ where: { organizationId, artifactDigest: digest, status: "passed" }, orderBy: { reportedAt: "desc" }, select: { detail: true } });
  const sbom = (row?.detail as { sbom?: unknown } | null)?.sbom;
  return Array.isArray(sbom) ? (sbom as SbomComponent[]) : null;
}

export type SbomChange =
  | { status: "ready"; runningDigest: string; added: number; removed: number; changed: number; unchanged: number; detail: Pick<SbomDiff, "added" | "removed" | "changed"> }
  | { status: "first_release" | "not_reported" | "unavailable" };

export async function readSbomChange(input: { organizationId: string; environmentId: string; repositoryFullName: string; candidateDigest: string }): Promise<SbomChange> {
  try {
    const candidate = await componentsFor(input.organizationId, input.candidateDigest);
    if (!candidate) return { status: "not_reported" };
    const running = await prisma.deploymentExecution.findFirst({
      where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, deployMode: "image", status: "completed", conclusion: "success", artifactDigest: { not: null } },
      orderBy: { createdAt: "desc" }, select: { artifactDigest: true },
    });
    if (!running?.artifactDigest) return { status: "first_release" };
    const before = await componentsFor(input.organizationId, running.artifactDigest);
    if (!before) return { status: "not_reported" };
    const d = diffSbom(before, candidate);
    return { status: "ready", runningDigest: running.artifactDigest, added: d.added.length, removed: d.removed.length, changed: d.changed.length, unchanged: d.unchanged, detail: { added: d.added.slice(0, LIST_CAP), removed: d.removed.slice(0, LIST_CAP), changed: d.changed.slice(0, LIST_CAP) } };
  } catch {
    return { status: "unavailable" };
  }
}
