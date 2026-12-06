/**
 * Reads what the Open water picture draws for one workspace: its environments with their change window
 * rules, the deploys that finished successfully and the deploys a release gate refused, over the days
 * around now. Read-only; each part fails on its own so a missing one leaves the rest drawn.
 */
import { prisma } from "@/lib/db";
import type { OpenWaterData, OwDeploy, OwRefusal } from "./openWater";
export type { OpenWaterData } from "./openWater";

export const OW_DAYS_BACK = 3;
export const OW_DAYS_AHEAD = 4;
const DAY = 86_400_000;
const ROW_LIMIT = 2000;


export async function readOpenWater(organizationId: string, now = new Date()): Promise<OpenWaterData | null> {
  // One day wider than the rail, so a viewer in any time zone still gets every mark on their first day.
  const since = new Date(now.getTime() - (OW_DAYS_BACK + 1) * DAY);
  const environments = await prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 50, select: { id: true, name: true, tier: true, changeWindowRuleJson: true } }).catch(() => null);
  if (!environments) return null;
  const [deploys, refusals] = await Promise.all([
    prisma.deploymentExecution.findMany({ where: { organizationId, conclusion: "success", completedAt: { gte: since } }, orderBy: { completedAt: "desc" }, take: ROW_LIMIT, select: { environmentId: true, repositoryFullName: true, completedAt: true } })
      .then((rows) => rows.flatMap((r): OwDeploy[] => (r.completedAt ? [{ environmentId: r.environmentId, at: r.completedAt.toISOString(), label: r.repositoryFullName }] : []))).catch(() => null),
    prisma.auditEvent.findMany({ where: { organizationId, kind: "release.gate_refused", createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: ROW_LIMIT, select: { subjectId: true, createdAt: true, detailJson: true } })
      .then((rows) => rows.flatMap((r): OwRefusal[] => {
        const d = r.detailJson && typeof r.detailJson === "object" && !Array.isArray(r.detailJson) ? (r.detailJson as Record<string, unknown>) : {};
        return r.subjectId ? [{ environmentId: r.subjectId, at: r.createdAt.toISOString(), reason: typeof d.reason === "string" ? d.reason : "other", label: typeof d.repositoryFullName === "string" ? d.repositoryFullName : undefined }] : [];
      })).catch(() => null),
  ]);
  return { environments: environments.map((e) => ({ id: e.id, name: e.name, tier: String(e.tier), changeWindowRuleJson: e.changeWindowRuleJson })), deploys, refusals, readAt: now.toISOString() };
}
