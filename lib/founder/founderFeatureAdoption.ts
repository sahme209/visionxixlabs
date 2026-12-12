/**
 * Reads, across every workspace, the records each V19 feature writes when it is used, for the
 * founder's feature adoption view. Read-only. Each feature is read on its own: one that cannot be
 * read is null (shown as "Not read"), never zero. Whole failure returns null.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { featureAdoption, weekFeatures, workspaceFeatures, workspaceFeaturesByOrg, type FeatureAdoption, type FeatureId, type FeatureUse, type WeekFeatures, type WorkspaceFeatures } from "./featureAdoption";

const CAP = 20_000;
const DAY = 86_400_000;

type Row = { organizationId: string; at: Date };

/** One reader per feature: its records since `since`, for one workspace when `org` is given. */
function featureReaders(since: Date, org?: string): Record<FeatureId, () => Promise<Row[]>> {
  const only = org ? { organizationId: org } : {};
  const created = { createdAt: { gt: since }, ...only };
  const pick = { organizationId: true, createdAt: true } as const;
  const asRows = (rows: Array<{ organizationId: string; createdAt: Date }>): Row[] => rows.map((r) => ({ organizationId: r.organizationId, at: r.createdAt }));
  return {
    secrets: async () => asRows(await prisma.secretUse.findMany({ where: created, select: pick, take: CAP })),
    flags: async () => asRows(await prisma.v19FlagFlip.findMany({ where: created, select: pick, take: CAP })),
    change_tickets: async () => asRows(await prisma.v19ChangeTicket.findMany({ where: created, select: pick, take: CAP })),
    deploy_calendar: async () => asRows(await prisma.deploySlot.findMany({ where: created, select: pick, take: CAP })),
    preview: async () => asRows(await prisma.previewVisit.findMany({ where: created, select: pick, take: CAP })),
    handoffs: async () => asRows(await prisma.approvalHandoff.findMany({ where: created, select: pick, take: CAP })),
    runner_tests: async () => asRows(await prisma.ciJob.findMany({ where: created, select: pick, take: CAP })),
    merge_queue: async () => (await prisma.codeMergeQueueEntry.findMany({ where: { enqueuedAt: { gt: since }, ...only }, select: { organizationId: true, enqueuedAt: true }, take: CAP })).map((r) => ({ organizationId: r.organizationId, at: r.enqueuedAt })),
    agent_goals: async () => asRows(await prisma.agentGoal.findMany({ where: created, select: pick, take: CAP })),
    agent_routines: async () => asRows(await prisma.agentRoutine.findMany({ where: created, select: pick, take: CAP })),
    agent_sandbox: async () => asRows(await prisma.agentSandboxRun.findMany({ where: created, select: pick, take: CAP })),
    auditor_room: async () => asRows(await prisma.auditorRoom.findMany({ where: created, select: pick, take: CAP })),
    hosting_releases: async () => asRows(await prisma.hostingRollout.findMany({ where: created, select: pick, take: CAP })),
    batch_runs: async () => asRows(await prisma.batchRun.findMany({ where: created, select: pick, take: CAP })),
  };
}

/**
 * Which features one workspace used in the last 60 days, for its back-office page. Each feature is
 * read on its own (unreadable = "Not read"). The page that calls this records the V19 access.
 */
export async function readWorkspaceFeatures(org: string, now = new Date()): Promise<WorkspaceFeatures | null> {
  try {
    const readers = featureReaders(new Date(now.getTime() - 60 * DAY), org);
    const ids = Object.keys(readers) as FeatureId[];
    const results = await Promise.all(ids.map((id) => readers[id]().catch(() => null)));
    const uses = {} as Record<FeatureId, FeatureUse[] | null>;
    ids.forEach((id, i) => { const rows = results[i]; uses[id] = rows === null ? null : rows.map((r) => ({ org: r.organizationId, at: r.at.toISOString() })); });
    return workspaceFeatures(uses, now);
  } catch {
    return null;
  }
}

export async function readFeatureAdoption(now = new Date()): Promise<{ adoption: FeatureAdoption; capped: boolean } | null> {
  const readers = featureReaders(new Date(now.getTime() - 60 * DAY));

  try {
    const ids = Object.keys(readers) as FeatureId[];
    const [deploying, paying, ...results] = await Promise.all([
      prisma.deploymentExecution.findMany({ where: { createdAt: { gt: new Date(now.getTime() - 30 * DAY) } }, select: { organizationId: true }, distinct: ["organizationId"], take: CAP }),
      readPayingOrgs(),
      ...ids.map((id) => readers[id]().catch(() => null)),
    ]);
    const uses = {} as Record<FeatureId, FeatureUse[] | null>;
    let capped = false;
    ids.forEach((id, i) => {
      const rows = results[i];
      if (rows && rows.length >= CAP) capped = true;
      uses[id] = rows === null ? null : rows.map((r) => ({ org: r.organizationId, at: r.at.toISOString() }));
    });
    return { adoption: featureAdoption({ uses, deployingOrgs: deploying.map((d) => d.organizationId), payingOrgs: paying }, now), capped };
  } catch {
    return null;
  }
}

/**
 * Workspaces paying now, by the same rule as customer health (a paid tier, active or past due).
 * Null when it cannot be read, so the paying split shows as unknown, never as zero.
 */
async function readPayingOrgs(): Promise<string[] | null> {
  try {
    const plans = await prisma.tenantBillingPlan.findMany({ where: { status: { in: ["active", "past_due"] }, tier: { not: "free" } }, select: { organizationId: true }, take: 50_000 });
    return plans.map((p) => p.organizationId);
  } catch {
    return null;
  }
}

/**
 * Every workspace's own feature use in the last 60 days, for Reach out today. A feature whose read
 * hit the row cap is treated as not read: a cut-off list could miss recent use and make a feature
 * look stopped. Whole failure returns null.
 */
export async function readFeaturesByWorkspace(now = new Date()): Promise<Map<string, WorkspaceFeatures> | null> {
  try {
    const readers = featureReaders(new Date(now.getTime() - 60 * DAY));
    const ids = Object.keys(readers) as FeatureId[];
    const results = await Promise.all(ids.map((id) => readers[id]().catch(() => null)));
    const uses = {} as Record<FeatureId, FeatureUse[] | null>;
    ids.forEach((id, i) => { const rows = results[i]; uses[id] = rows === null || rows.length >= CAP ? null : rows.map((r) => ({ org: r.organizationId, at: r.at.toISOString() })); });
    return workspaceFeaturesByOrg(uses, now);
  } catch {
    return null;
  }
}

/**
 * Feature use for the founder's week: the last 14 days of each feature's records. A feature whose
 * read hit the row cap is not read, since a cut-off list would undercount this week. Whole failure
 * returns null.
 */
export async function readWeekFeatures(now = new Date()): Promise<WeekFeatures | null> {
  try {
    const readers = featureReaders(new Date(now.getTime() - 14 * DAY));
    const ids = Object.keys(readers) as FeatureId[];
    const results = await Promise.all(ids.map((id) => readers[id]().catch(() => null)));
    const uses = {} as Record<FeatureId, FeatureUse[] | null>;
    ids.forEach((id, i) => { const rows = results[i]; uses[id] = rows === null || rows.length >= CAP ? null : rows.map((r) => ({ org: r.organizationId, at: r.at.toISOString() })); });
    return weekFeatures(uses, now);
  } catch {
    return null;
  }
}
