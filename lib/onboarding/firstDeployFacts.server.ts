/**
 * Reads the four facts behind the first-deploy steps from real workspace records. Null when any
 * read fails, so a step is never shown as done on a guess.
 */
import "server-only";
import { prisma } from "@/lib/db";
import type { FirstDeployFacts } from "./firstDeploySteps";

export async function readFirstDeployFacts(organizationId: string): Promise<FirstDeployFacts | null> {
  try {
    const [activeIntegrations, environments, deployments, members] = await Promise.all([
      prisma.tenantIntegrationConnection.count({ where: { organizationId, status: "active" } }),
      prisma.environment.count({ where: { organizationId } }),
      prisma.deploymentExecution.count({ where: { organizationId } }),
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } }),
    ]);
    return { activeIntegrations, environments, deployments, members };
  } catch {
    return null;
  }
}
