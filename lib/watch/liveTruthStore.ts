import "server-only";
/**
 * Live truth storage and runs. Composes liveTruth.ts (pure) with Prisma, the release V19 says is live
 * (watchStore.releasesAt) and one version-address read (liveTruthProbe.ts). Settings changes are audited
 * (`live_truth.source_saved`, `live_truth.source_removed`); the first reading that shows a different commit for a
 * release is audited once (`live_truth.mismatch`). Audit writes are best-effort; readings are the record.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { releasesAt } from "./watchStore";
import {
  canCheckNow, isNewMismatch, liveTruth, readCommit, readingDue, READING_RETENTION_DAYS, validateSource,
  type LiveTruth, type LiveTruthRow, type LiveTruthVerdict, type ReadFailure, type Reading, type SourceInputError,
} from "./liveTruth";
import type { VersionProber } from "./liveTruthProbe";

type Ctx = { organizationId: string; userId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 86_400_000;
export const LIVE_TRUTH_RUN_BUDGET_MS = 120_000;
const RUN_LIMIT = 200;

async function audit(organizationId: string, actorUserId: string | null, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "watch_service", subjectId, summary, actorUserId, ...(detailJson ? { detailJson } : {}) }); } catch { /* best-effort */ }
}

type ServiceRow = { id: string; organizationId: string; name: string; environmentId: string; repositoryFullName: string };
type SourceRow = { serviceId: string; organizationId: string; versionUrl: string; headerName: string | null; lastReadAt: Date | null };

const toReading = (r: { at: Date; servedSha: string | null; failure: string | null }): Reading => ({ at: r.at, servedSha: r.servedSha, failure: (r.failure as ReadFailure | null) ?? null });

// ---------- settings ----------

export async function saveSource(ctx: Ctx, serviceId: string, raw: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: SourceInputError | "not_found" }> {
  if (!ID_RE.test(serviceId)) return { ok: false, error: "not_found" };
  const v = validateSource(raw);
  if (!v.ok) return v;
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId }, select: { id: true, name: true } });
  if (!service) return { ok: false, error: "not_found" };
  await prisma.liveTruthSource.upsert({
    where: { serviceId },
    create: { organizationId: ctx.organizationId, serviceId, versionUrl: v.value.versionUrl, headerName: v.value.headerName, createdByUserId: ctx.userId },
    update: { versionUrl: v.value.versionUrl, headerName: v.value.headerName, lastReadAt: null },
  });
  await audit(ctx.organizationId, ctx.userId, "live_truth.source_saved", serviceId, `Live truth for ${service.name} now reads ${new URL(v.value.versionUrl).host}${v.value.headerName ? ` (header ${v.value.headerName})` : ""}`, { host: new URL(v.value.versionUrl).host, header: v.value.headerName });
  return { ok: true };
}

export async function removeSource(ctx: Ctx, serviceId: string): Promise<boolean> {
  if (!ID_RE.test(serviceId)) return false;
  const removed = await prisma.liveTruthSource.deleteMany({ where: { serviceId, organizationId: ctx.organizationId } });
  if (removed.count !== 1) return false;
  await audit(ctx.organizationId, ctx.userId, "live_truth.source_removed", serviceId, "Live truth stopped for this service");
  return true;
}

// ---------- one reading ----------

async function readOnce(service: ServiceRow, source: SourceRow, read: VersionProber): Promise<{ reading: Reading; truth: LiveTruth }> {
  const answer = await read({ versionUrl: source.versionUrl, headerName: source.headerName });
  const { servedSha, failure } = readCommit(answer, source.headerName);
  const at = new Date();
  const { current, previous } = await releasesAt(service.organizationId, service.environmentId, service.repositoryFullName, at);
  const reading: Reading = { at, servedSha, failure };
  const truth = liveTruth({ claimed: current, previous, reading, now: at });
  const before = current ? await prisma.liveTruthReading.findFirst({ where: { serviceId: service.id, claimedExecutionId: current.executionId }, orderBy: { at: "desc" }, select: { verdict: true } }) : null;
  await prisma.liveTruthReading.create({ data: { organizationId: service.organizationId, serviceId: service.id, at, servedSha, failure, claimedExecutionId: current?.executionId ?? null, claimedSha: current?.commitSha ?? null, verdict: truth.verdict } });
  await prisma.liveTruthSource.update({ where: { serviceId: service.id }, data: { lastReadAt: at } });
  if (isNewMismatch(truth.verdict, (before?.verdict as LiveTruthVerdict | undefined) ?? null)) {
    await audit(service.organizationId, null, "live_truth.mismatch", service.id, `${service.name}: ${truth.sentence}`, { claimedSha: truth.claimedSha, servedSha: truth.servedSha, verdict: truth.verdict, executionId: current?.executionId ?? null });
  }
  return { reading, truth };
}

export type CheckNowResult = { ok: true; truth: LiveTruth } | { ok: false; error: "not_found" | "no_source" | "read_recently" };

export async function checkNow(ctx: Ctx, serviceId: string, read: VersionProber, now = new Date()): Promise<CheckNowResult> {
  if (!ID_RE.test(serviceId)) return { ok: false, error: "not_found" };
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId }, select: { id: true, organizationId: true, name: true, environmentId: true, repositoryFullName: true } });
  if (!service) return { ok: false, error: "not_found" };
  const source = await prisma.liveTruthSource.findUnique({ where: { serviceId } });
  if (!source || source.organizationId !== ctx.organizationId) return { ok: false, error: "no_source" };
  if (!canCheckNow(source.lastReadAt, now)) return { ok: false, error: "read_recently" };
  // Claim the slot first so two clicks never read twice.
  const claimed = await prisma.liveTruthSource.updateMany({ where: { serviceId, lastReadAt: source.lastReadAt }, data: { lastReadAt: now } });
  if (claimed.count !== 1) return { ok: false, error: "read_recently" };
  const { truth } = await readOnce(service, source, read);
  return { ok: true, truth };
}

// ---------- the background run ----------

export async function runLiveTruth(deps: { read: VersionProber; clock?: () => number }, now = new Date()): Promise<{ ran: number; mismatched: number; pruned: number }> {
  const clock = deps.clock ?? (() => Date.now());
  const started = clock();
  const sources = await prisma.liveTruthSource.findMany({ orderBy: { lastReadAt: { sort: "asc", nulls: "first" } }, take: RUN_LIMIT });
  const due = sources.filter((s) => readingDue(s.lastReadAt, now));
  const services = due.length ? await prisma.watchService.findMany({ where: { id: { in: due.map((s) => s.serviceId) } }, select: { id: true, organizationId: true, name: true, environmentId: true, repositoryFullName: true } }) : [];
  let ran = 0, mismatched = 0;
  for (const source of due) {
    if (clock() - started > LIVE_TRUTH_RUN_BUDGET_MS) break;
    const service = services.find((s) => s.id === source.serviceId && s.organizationId === source.organizationId);
    if (!service) continue;
    const claimed = await prisma.liveTruthSource.updateMany({ where: { serviceId: source.serviceId, lastReadAt: source.lastReadAt }, data: { lastReadAt: now } });
    if (claimed.count !== 1) continue;
    try {
      const { truth } = await readOnce(service, source, deps.read);
      ran++;
      if (truth.verdict === "serving_previous" || truth.verdict === "serving_other") mismatched++;
    } catch { /* one service's failure never stops the run */ }
  }
  // Pruning is housekeeping: a failure here never fails a run whose reads went through.
  const pruned = await prisma.liveTruthReading.deleteMany({ where: { at: { lt: new Date(now.getTime() - READING_RETENTION_DAYS * DAY) } } }).then((r) => r.count, () => 0);
  return { ran, mismatched, pruned };
}

// ---------- reading it back ----------

export type { LiveTruthRow } from "./liveTruth";

export async function readLiveTruth(organizationId: string, now = new Date()): Promise<LiveTruthRow[]> {
  const [services, sources, environments] = await Promise.all([
    prisma.watchService.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, organizationId: true, name: true, environmentId: true, repositoryFullName: true } }),
    prisma.liveTruthSource.findMany({ where: { organizationId }, take: 50 }),
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true }, take: 100 }),
  ]);
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  return Promise.all(services.map(async (s) => {
    const source = sources.find((x) => x.serviceId === s.id) ?? null;
    const [{ current, previous }, recent] = await Promise.all([
      releasesAt(organizationId, s.environmentId, s.repositoryFullName, now),
      source ? prisma.liveTruthReading.findMany({ where: { serviceId: s.id, at: { gte: new Date(now.getTime() - DAY) } }, orderBy: { at: "desc" }, take: 12, select: { at: true, servedSha: true, failure: true, verdict: true, claimedSha: true } }) : Promise.resolve([]),
    ]);
    const truth: LiveTruth = source
      ? liveTruth({ claimed: current, previous, reading: recent[0] ? toReading(recent[0]) : null, now })
      : { verdict: "not_known", reason: null, claimedSha: current?.commitSha ?? null, servedSha: null, checkedAt: null, sentence: "No version address is set for this service, so V19 cannot ask it which commit it serves." };
    return {
      serviceId: s.id, service: s.name, environmentId: s.environmentId, environmentName: envName.get(s.environmentId) ?? "Removed environment", repositoryFullName: s.repositoryFullName,
      source: source ? { host: new URL(source.versionUrl).host, versionUrl: source.versionUrl, headerName: source.headerName } : null,
      truth, claimedSince: current?.liveSince ?? null,
      history: recent.map((r) => ({ at: r.at, verdict: r.verdict as LiveTruthVerdict, servedSha: r.servedSha, claimedSha: r.claimedSha })),
    };
  }));
}

/**
 * What the service for one repository in one environment says it serves, for views that reason from "what V19
 * deployed" (Compare environments, the rollback note). Null when no Watch service has a version address there:
 * then there is nothing to say, and callers say nothing rather than guess. Reads stored readings only.
 */
export async function servingNow(organizationId: string, environmentId: string, repository: string, now = new Date()): Promise<{ service: string; truth: LiveTruth } | null> {
  const plain = repository.replace(/^github:/, "");
  const services = await prisma.watchService.findMany({ where: { organizationId, environmentId, repositoryFullName: { in: [plain, `github:${plain}`] } }, orderBy: { createdAt: "asc" }, take: 10, select: { id: true, name: true, repositoryFullName: true } });
  if (!services.length) return null;
  const source = await prisma.liveTruthSource.findFirst({ where: { organizationId, serviceId: { in: services.map((s) => s.id) } }, select: { serviceId: true } });
  const service = source ? services.find((s) => s.id === source.serviceId) : null;
  if (!service) return null;
  const [{ current, previous }, last] = await Promise.all([
    releasesAt(organizationId, environmentId, service.repositoryFullName, now),
    prisma.liveTruthReading.findFirst({ where: { serviceId: service.id }, orderBy: { at: "desc" }, select: { at: true, servedSha: true, failure: true } }),
  ]);
  return { service: service.name, truth: liveTruth({ claimed: current, previous, reading: last ? toReading(last) : null, now }) };
}
