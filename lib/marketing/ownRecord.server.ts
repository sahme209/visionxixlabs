import "server-only";
import { prisma } from "@/lib/db";
import { OWN_PUBLIC_REPOSITORY, OWN_RECORD_DAYS, OWN_RECORD_MAX_ROWS, shapeOwnRecord, type OwnDeploy } from "./ownRecord";

/**
 * Reads V19's own workspace (V19_OWN_WORKSPACE_ID). Returns null when the
 * workspace isn't set or can't be read, so the page says the record isn't
 * available instead of showing an empty one.
 */
export async function readOwnRecord(now = new Date()): Promise<OwnDeploy[] | null> {
  const organizationId = process.env.V19_OWN_WORKSPACE_ID?.trim();
  if (!organizationId) return null;
  try {
    const since = new Date(now.getTime() - OWN_RECORD_DAYS * 24 * 60 * 60 * 1000);
    const executions = await prisma.deploymentExecution.findMany({
      where: { organizationId, repositoryFullName: OWN_PUBLIC_REPOSITORY, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: OWN_RECORD_MAX_ROWS,
      select: {
        id: true, repositoryFullName: true, environmentId: true, sourceCommitSha: true,
        status: true, conclusion: true, workflowUrl: true, createdAt: true,
      },
    });
    if (executions.length === 0) return [];
    const [environments, approvals] = await Promise.all([
      prisma.environment.findMany({
        where: { organizationId, id: { in: [...new Set(executions.map((e) => e.environmentId))] } },
        select: { id: true, name: true },
      }),
      prisma.deployApprovalRequest.findMany({
        where: { organizationId, usedByExecutionId: { in: executions.map((e) => e.id) } },
        select: { usedByExecutionId: true, approvals: true },
      }),
    ]);
    const names = new Map(environments.map((e) => [e.id, e.name]));
    return shapeOwnRecord(
      executions.map((e) => ({ ...e, environmentName: names.get(e.environmentId) ?? "environment" })),
      approvals,
    );
  } catch {
    return null;
  }
}
