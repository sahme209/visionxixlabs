import "server-only";
import { prisma } from "@/lib/db";
import type { YourRecordFacts } from "./yourRecord";

/** Null when any count can't be read, so the card never shows a partial record as the whole. */
export async function readYourRecord(organizationId: string): Promise<YourRecordFacts | null> {
  try {
    const [deploys, approvals, governedChanges, observedChanges, first] = await Promise.all([
      prisma.deploymentExecution.count({ where: { organizationId } }),
      prisma.deployApprovalRequest.count({ where: { organizationId, status: { in: ["approved", "used"] } } }),
      prisma.governedChange.count({ where: { organizationId } }),
      prisma.observedChange.count({ where: { organizationId } }),
      prisma.deploymentExecution.findFirst({ where: { organizationId }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    ]);
    return { deploys, approvals, governedChanges, observedChanges, since: first?.createdAt ?? null };
  } catch {
    return null;
  }
}
