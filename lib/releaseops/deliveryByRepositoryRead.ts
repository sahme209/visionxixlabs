import "server-only";
import { prisma } from "@/lib/db";
import { DELIVERY_ROW_LIMIT, deliveryByRepository, type RepositoryDelivery } from "./deliveryByRepository";

/** Reads one workspace's recorded runs for the window and summarizes them per repository. */
export async function readDeliveryByRepository(organizationId: string, windowDays: number, now = new Date()): Promise<{ repositories: RepositoryDelivery[]; truncated: boolean }> {
  const rows = await prisma.deploymentExecution.findMany({
    where: { organizationId, createdAt: { gte: new Date(now.getTime() - windowDays * 86_400_000) } },
    orderBy: { createdAt: "desc" }, take: DELIVERY_ROW_LIMIT + 1,
    select: { repositoryFullName: true, status: true, conclusion: true, createdAt: true, completedAt: true, rollbackStatus: true, sourceCommittedAt: true },
  });
  return { repositories: deliveryByRepository(rows.slice(0, DELIVERY_ROW_LIMIT), windowDays), truncated: rows.length > DELIVERY_ROW_LIMIT };
}
