import "server-only";
import { prisma } from "@/lib/db";
import {
  accessToDecide, batchToDecide, pausesToDecide, ticketsToDecide,
  type Decider, type OtherDecisions,
} from "./otherDecisions";

async function settle<T>(read: () => Promise<T>): Promise<T | undefined> {
  try { return await read(); } catch { return undefined; }
}

const take = 50;

/**
 * Reads the decisions other V19 services wait on for one person. Each queue is read on its own; a failed read
 * leaves that list undefined and never hides the others. Names and environment names only, never secret values.
 */
export async function readOtherDecisions(organizationId: string, who: { userId: string; isAdmin: boolean }, now = new Date()): Promise<OtherDecisions> {
  const [access, tickets, batch, environments, groups, pauses] = await Promise.all([
    settle(() => prisma.privilegedAccessGrant.findMany({ where: { organizationId, status: "pending" }, orderBy: { requestedAt: "asc" }, take })),
    settle(() => prisma.v19ChangeTicket.findMany({ where: { organizationId, state: "awaiting_approval", windowEnd: { gt: now } }, orderBy: { createdAt: "asc" }, take })),
    settle(() => prisma.batchFlowChange.findMany({ where: { organizationId, status: "pending" }, orderBy: { createdAt: "asc" }, take,
      select: { id: true, flowId: true, definition: true, reason: true, status: true, requestedByUserId: true, createdAt: true } })),
    settle(() => prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, approverGroupId: true } })),
    settle(() => prisma.approverGroup.findMany({ where: { organizationId }, select: { id: true, memberUserIds: true } })),
    settle(() => readPausedRuns(organizationId)),
  ]);
  // Without environments and groups nobody can say who may approve tickets or batch changes, so those stay unknown.
  const membersOf = groups ? new Map(groups.map((g) => [g.id, g.memberUserIds])) : undefined;
  const approverGroups = environments && membersOf
    ? new Map(environments.filter((e) => e.approverGroupId).map((e) => [e.id, membersOf.get(e.approverGroupId!) ?? []] as const))
    : undefined;
  const envName = new Map((environments ?? []).map((e) => [e.id, e.name]));
  const decider: Decider = { ...who, approverGroups: approverGroups ?? new Map(), groupMembers: membersOf };

  const userIds = new Set<string>([
    ...(access ?? []).map((r) => r.userId), ...(tickets ?? []).map((t) => t.requestedBy),
    ...(batch ?? []).map((c) => c.requestedByUserId), ...(pauses ?? []).map((p) => p.startedByUserId),
  ]);
  const flowIds = [...new Set((batch ?? []).map((c) => c.flowId))];
  const [users, flows] = await Promise.all([
    userIds.size ? settle(() => prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true, email: true } })) : Promise.resolve([]),
    flowIds.length ? settle(() => prisma.batchFlow.findMany({ where: { organizationId, id: { in: flowIds } }, select: { id: true, name: true } })) : Promise.resolve([]),
  ]);
  const names = new Map((users ?? []).map((u) => [u.id, u.name || u.email || "A member"]));
  const name = (id: string) => names.get(id) ?? "A member";
  const flowName = new Map((flows ?? []).map((f) => [f.id, f.name]));

  return {
    access: access ? accessToDecide(access, decider, name) : undefined,
    changeTickets: tickets && approverGroups
      ? ticketsToDecide(tickets.map((t) => ({ ...t, environmentName: envName.get(t.environmentId) ?? t.environmentSlug })), decider, name, now)
      : undefined,
    batch: batch && approverGroups
      ? batchToDecide(batch.map((c) => {
        const def = c.definition && typeof c.definition === "object" && !Array.isArray(c.definition) ? c.definition as Record<string, unknown> : {};
        return { ...c, flowName: flowName.get(c.flowId) ?? (typeof def.name === "string" ? def.name : "a flow"),
          environmentId: typeof def.environmentId === "string" ? def.environmentId : null };
      }), decider, name)
      : undefined,
    // A pause whose step names a group can't be placed without the groups, so the list stays unknown then.
    releasePauses: pauses && environments && membersOf
      ? pausesToDecide(pauses.map((p) => ({ ...p, environmentName: envName.get(p.environmentId) ?? "an environment" })), decider, name)
      : undefined,
  };
}

/** Release runs waiting at a manual step, with what the answer rule needs. Oldest first. */
type PausedRun = { runId: string; release: string; process: string; environmentId: string; pause: string; since: Date; startedByUserId: string; allowDeployer: boolean; responsibleGroupId: string | null };

async function readPausedRuns(organizationId: string): Promise<PausedRun[]> {
  const runs = await prisma.deployReleaseRun.findMany({ where: { organizationId, status: "waiting" }, orderBy: { updatedAt: "asc" }, take,
    select: { id: true, releaseId: true, environmentId: true, part: true, parts: true, startedByUserId: true, updatedAt: true } });
  if (!runs.length) return [];
  const releases = await prisma.deployRelease.findMany({ where: { organizationId, id: { in: runs.map((r) => r.releaseId) } }, select: { id: true, version: true, processId: true } });
  const processes = await prisma.deployProcess.findMany({ where: { organizationId, id: { in: releases.map((r) => r.processId) } }, select: { id: true, slug: true } });
  return runs.flatMap((r): PausedRun[] => {
    const parts = Array.isArray(r.parts) ? r.parts as Array<{ pauseAfter?: { name?: unknown; allowDeployer?: unknown; responsibleGroupId?: unknown } | null } | null> : [];
    const pause = parts[r.part]?.pauseAfter;
    const release = releases.find((x) => x.id === r.releaseId);
    if (!pause || !release) return [];
    return [{ runId: r.id, release: release.version, process: processes.find((p) => p.id === release.processId)?.slug ?? "a deploy process", environmentId: r.environmentId,
      pause: typeof pause.name === "string" && pause.name ? pause.name : "Manual intervention", since: r.updatedAt, startedByUserId: r.startedByUserId,
      allowDeployer: pause.allowDeployer === true, responsibleGroupId: typeof pause.responsibleGroupId === "string" && pause.responsibleGroupId ? pause.responsibleGroupId : null }];
  });
}
