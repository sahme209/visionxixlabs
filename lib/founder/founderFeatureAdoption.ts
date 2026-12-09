/**
 * Reads, across every workspace, the records each V19 feature writes when it is used, for the
 * founder's feature adoption view. Read-only. Each feature is read on its own: one that cannot be
 * read is null (shown as "Not read"), never zero. Whole failure returns null.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { featureAdoption, type FeatureAdoption, type FeatureId, type FeatureUse } from "./featureAdoption";

const CAP = 20_000;
const DAY = 86_400_000;

type Row = { organizationId: string; at: Date };

export async function readFeatureAdoption(now = new Date()): Promise<{ adoption: FeatureAdoption; capped: boolean } | null> {
  const since = new Date(now.getTime() - 60 * DAY);
  const created = { createdAt: { gt: since } };
  const pick = { organizationId: true, createdAt: true } as const;
  const asRows = (rows: Array<{ organizationId: string; createdAt: Date }>): Row[] => rows.map((r) => ({ organizationId: r.organizationId, at: r.createdAt }));

  const readers: Record<FeatureId, () => Promise<Row[]>> = {
    secrets: async () => asRows(await prisma.secretUse.findMany({ where: created, select: pick, take: CAP })),
    flags: async () => asRows(await prisma.v19FlagFlip.findMany({ where: created, select: pick, take: CAP })),
    change_tickets: async () => asRows(await prisma.v19ChangeTicket.findMany({ where: created, select: pick, take: CAP })),
    deploy_calendar: async () => asRows(await prisma.deploySlot.findMany({ where: created, select: pick, take: CAP })),
    preview: async () => asRows(await prisma.previewVisit.findMany({ where: created, select: pick, take: CAP })),
    handoffs: async () => asRows(await prisma.approvalHandoff.findMany({ where: created, select: pick, take: CAP })),
    runner_tests: async () => asRows(await prisma.ciJob.findMany({ where: created, select: pick, take: CAP })),
    merge_queue: async () => (await prisma.codeMergeQueueEntry.findMany({ where: { enqueuedAt: { gt: since } }, select: { organizationId: true, enqueuedAt: true }, take: CAP })).map((r) => ({ organizationId: r.organizationId, at: r.enqueuedAt })),
    agent_goals: async () => asRows(await prisma.agentGoal.findMany({ where: created, select: pick, take: CAP })),
    agent_routines: async () => asRows(await prisma.agentRoutine.findMany({ where: created, select: pick, take: CAP })),
    agent_sandbox: async () => asRows(await prisma.agentSandboxRun.findMany({ where: created, select: pick, take: CAP })),
    auditor_room: async () => asRows(await prisma.auditorRoom.findMany({ where: created, select: pick, take: CAP })),
  };

  try {
    const ids = Object.keys(readers) as FeatureId[];
    const [deploying, ...results] = await Promise.all([
      prisma.deploymentExecution.findMany({ where: { createdAt: { gt: new Date(now.getTime() - 30 * DAY) } }, select: { organizationId: true }, distinct: ["organizationId"], take: CAP }),
      ...ids.map((id) => readers[id]().catch(() => null)),
    ]);
    const uses = {} as Record<FeatureId, FeatureUse[] | null>;
    let capped = false;
    ids.forEach((id, i) => {
      const rows = results[i] as Row[] | null;
      if (rows && rows.length >= CAP) capped = true;
      uses[id] = rows === null ? null : rows.map((r) => ({ org: r.organizationId, at: r.at.toISOString() }));
    });
    return { adoption: featureAdoption({ uses, deployingOrgs: deploying.map((d) => d.organizationId) }, now), capped };
  } catch {
    return null;
  }
}
