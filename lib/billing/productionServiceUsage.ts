import "server-only";
import { prisma } from "@/lib/db";
import { serviceCharge, type ServiceCharge } from "./servicePricing";
import { importGraceUntil } from "@/lib/import/importPlan";

/**
 * Production services for one workspace and month: distinct repositories V19 dispatched to an
 * environment of tier "prod" that month (reservations that never dispatched are not counted).
 * The workspace's start is its earliest membership, which decides the early-sign-up allowance.
 */
export async function readProductionServiceUsage(organizationId: string, month: string): Promise<ServiceCharge & { repositories: string[] }> {
  const [y, m] = month.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1)), end = new Date(Date.UTC(y, m, 1));
  const [prodEnvironments, firstMember, firstImport] = await Promise.all([
    prisma.environment.findMany({ where: { organizationId, tier: "prod" }, select: { id: true } }),
    prisma.orgMembership.findFirst({ where: { organizationId }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    // A Harness or Octopus import waives service charges for its first 6 months.
    prisma.platformImport.findFirst({ where: { organizationId, qualifiesForGrace: true }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
  ]);
  const environmentIds = prodEnvironments.map((e) => e.id);
  const rows = environmentIds.length === 0 ? [] : await prisma.deploymentExecution.groupBy({
    by: ["repositoryFullName"],
    where: { organizationId, environmentId: { in: environmentIds }, createdAt: { gte: start, lt: end }, NOT: { status: "reserved" } },
  });
  const repositories = rows.map((r) => r.repositoryFullName).sort();
  return { ...serviceCharge({ month, services: repositories.length, workspaceCreatedAt: firstMember?.createdAt ?? new Date(), importGraceUntil: importGraceUntil(firstImport?.createdAt) }), repositories };
}
