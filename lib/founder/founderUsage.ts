/**
 * Reads deployment and V19 Hosting records across every workspace for the founder's product usage
 * view. Read-only; a failed read returns null so the page says so instead of guessing.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { productUsage, type ProductUsage } from "./productUsage";

const CAP = 50_000;

export async function readProductUsage(now = new Date()): Promise<{ usage: ProductUsage; capped: boolean } | null> {
  const since = new Date(now.getTime() - 60 * 86_400_000);
  try {
    const [executions, servers, apps, rollouts] = await Promise.all([
      prisma.deploymentExecution.findMany({ where: { createdAt: { gt: since } }, select: { organizationId: true, createdAt: true, status: true, conclusion: true, source: true, rollbackOfExecutionId: true }, take: CAP }),
      prisma.hostingServer.findMany({ select: { organizationId: true, status: true, lastSeenAt: true }, take: CAP }),
      prisma.hostingApp.findMany({ select: { organizationId: true }, take: CAP }),
      prisma.hostingRollout.findMany({ where: { createdAt: { gt: since } }, select: { organizationId: true, createdAt: true, status: true, kind: true, repositoryFullName: true, reason: true }, take: CAP }),
    ]);
    return {
      usage: productUsage({
        executions: executions.map((e) => ({ org: e.organizationId, at: e.createdAt.toISOString(), status: e.status, conclusion: e.conclusion, source: e.source, rollback: e.rollbackOfExecutionId !== null })),
        servers: servers.map((s) => ({ org: s.organizationId, status: s.status, lastSeenAt: s.lastSeenAt?.toISOString() ?? null })),
        apps: apps.map((a) => ({ org: a.organizationId })),
        rollouts: rollouts.map((r) => ({ org: r.organizationId, at: r.createdAt.toISOString(), status: r.status, kind: r.kind, repo: r.repositoryFullName, reason: r.reason })),
      }, now),
      capped: [executions, servers, apps, rollouts].some((r) => r.length >= CAP),
    };
  } catch {
    return null;
  }
}
