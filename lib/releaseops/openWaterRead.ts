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
  const [deployRows, refusalRows] = await Promise.all([
    prisma.deploymentExecution.findMany({ where: { organizationId, conclusion: "success", completedAt: { gte: since } }, orderBy: { completedAt: "desc" }, take: ROW_LIMIT, select: { id: true, environmentId: true, repositoryFullName: true, completedAt: true, createdAt: true, source: true, sourceRef: true, sourceCommitSha: true, changeTicket: true, triggeredByUserId: true } }).catch(() => null),
    prisma.auditEvent.findMany({ where: { organizationId, kind: "release.gate_refused", createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: ROW_LIMIT, select: { id: true, subjectId: true, createdAt: true, detailJson: true, actorUserId: true } }).catch(() => null),
  ]);
  // Names for the close-up of one deploy or refusal; without them the picture still draws.
  const userIds = [...new Set([...(deployRows ?? []).map((r) => r.triggeredByUserId), ...(refusalRows ?? []).map((r) => r.actorUserId)].filter((id): id is string => typeof id === "string" && id.length > 0))];
  const users = userIds.length > 0 ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  const nameOf = new Map(users.map((u) => [u.id, u.name ?? u.email ?? ""]));
  const who = (id: string | null | undefined) => (id ? nameOf.get(id) || undefined : undefined);
  const deploys = deployRows ? deployRows.flatMap((r): OwDeploy[] => (r.completedAt ? [{
    environmentId: r.environmentId, at: r.completedAt.toISOString(), label: r.repositoryFullName, id: r.id, startedAt: r.createdAt.toISOString(), by: who(r.triggeredByUserId),
    via: r.source === "agent" || r.source === "desktop" ? r.source : undefined, ref: r.sourceRef ?? undefined, commit: r.sourceCommitSha ?? undefined, ticket: r.changeTicket ?? undefined,
  }] : [])) : null;
  const refusals = refusalRows ? refusalRows.flatMap((r): OwRefusal[] => {
    const d = r.detailJson && typeof r.detailJson === "object" && !Array.isArray(r.detailJson) ? (r.detailJson as Record<string, unknown>) : {};
    return r.subjectId ? [{ environmentId: r.subjectId, at: r.createdAt.toISOString(), reason: typeof d.reason === "string" ? d.reason : "other", label: typeof d.repositoryFullName === "string" ? d.repositoryFullName : undefined, id: r.id, by: who(r.actorUserId) }] : [];
  }) : null;
  return { environments: environments.map((e) => ({ id: e.id, name: e.name, tier: String(e.tier), changeWindowRuleJson: e.changeWindowRuleJson })), deploys, refusals, readAt: now.toISOString() };
}
