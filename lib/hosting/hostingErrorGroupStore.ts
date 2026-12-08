import "server-only";
/**
 * V19 Hosting errors grouped into issues (IO). storeTraffic hands each minute's error lines here: every issue's
 * count, first and last seen and release are kept in HostingErrorGroup (30 days after last seen), and an alert goes
 * out when an issue is new or a resolved one comes back. The Logs tab's Errors view reads and triages them.
 * Kernel: hostingErrorGroups.ts.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { alertOnNewError } from "@/lib/hosting/hostingAlertsStore";
import { appSlots } from "@/lib/hosting/hostingRequestLogStore";
import { findWords } from "@/lib/hosting/hostingRuntimeLog";
import {
  ISSUE_PAGE, ISSUE_RETENTION_MS, issueAlertSummary, issuesSentence, NEW_ISSUE_MS, sightingAlerts, sightingChange,
  type IssueBatch, type IssueChange, type IssueFilters, type IssueStatus,
} from "@/lib/hosting/hostingErrorGroups";

/** Lines older than this already in the log for an environment that has no issues yet mean issues just switched on. */
const SEED_AFTER_MS = 2 * 60_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Record one minute of grouped error lines from one server. When an environment already printed errors before
 * issues existed (the first minute after this release), those issues are recorded quietly instead of alerting.
 */
export async function recordErrorGroups(organizationId: string, serverId: string, appOf: (slot: string) => string | null, batches: IssueBatch[], now = new Date()): Promise<void> {
  if (!batches.length) return;
  const slots = [...new Set(batches.map((b) => b.slot))];
  const [existing, known] = await Promise.all([
    prisma.hostingErrorGroup.findMany({ where: { organizationId, slot: { in: slots }, fingerprint: { in: [...new Set(batches.map((b) => b.fingerprint))] } }, select: { id: true, slot: true, fingerprint: true, status: true } }),
    prisma.hostingErrorGroup.groupBy({ by: ["slot"], where: { organizationId, slot: { in: slots } }, _count: { _all: true } }),
  ]);
  const byKey = new Map(existing.map((e) => [`${e.slot}|${e.fingerprint}`, e]));
  const quiet = new Set<string>();
  for (const slot of slots) {
    if (known.some((k) => k.slot === slot)) continue;
    const older = await prisma.hostingRuntimeLog.findFirst({ where: { organizationId, slot, level: "error", at: { lt: new Date(now.getTime() - SEED_AFTER_MS) } }, select: { id: true } });
    if (older) quiet.add(slot);
  }

  const toAlert = new Map<string, Array<{ change: Exclude<IssueChange, "seen">; title: string; rolloutId: string | null }>>();
  for (const b of batches) {
    const e = byKey.get(`${b.slot}|${b.fingerprint}`) ?? null;
    const change = sightingChange(e ? { status: e.status as IssueStatus } : null);
    try {
      if (!e) {
        await prisma.hostingErrorGroup.create({ data: { organizationId, appId: appOf(b.slot), slot: b.slot, fingerprint: b.fingerprint, title: b.title, sample: b.sample, count: b.count, firstSeenAt: b.firstAt, lastSeenAt: b.lastAt, firstRolloutId: b.rolloutId, lastRolloutId: b.rolloutId } });
      } else {
        await prisma.hostingErrorGroup.update({ where: { id: e.id }, data: { count: { increment: b.count }, lastSeenAt: b.lastAt, ...(b.rolloutId ? { lastRolloutId: b.rolloutId } : {}), ...(change === "regressed" ? { status: "open", statusAt: now, statusBy: null } : {}) } });
      }
    } catch (err) {
      // Another report created it a moment ago: count this minute on that row, without a second alert.
      if (err && typeof err === "object" && (err as { code?: unknown }).code === "P2002") {
        await prisma.hostingErrorGroup.updateMany({ where: { organizationId, slot: b.slot, fingerprint: b.fingerprint }, data: { count: { increment: b.count }, lastSeenAt: b.lastAt } }).catch(() => undefined);
      }
      continue;
    }
    if (change === "seen" || quiet.has(b.slot) || !sightingAlerts(change, e ? (e.status as IssueStatus) : null)) continue;
    const list = toAlert.get(b.slot) ?? [];
    list.push({ change, title: b.title, rolloutId: b.rolloutId });
    toAlert.set(b.slot, list);
  }

  for (const [slot, list] of toAlert) {
    const first = list[0]!;
    const release = first.rolloutId ? await prisma.hostingRollout.findFirst({ where: { id: first.rolloutId, organizationId }, select: { commitSha: true } }).catch(() => null) : null;
    await alertOnNewError(organizationId, serverId, slot, issueAlertSummary(first.change, first.title, release ? release.commitSha.slice(0, 7) : null, list.length - 1), now);
  }
}

/** Forget issues nobody has seen for 30 days (their lines went after 3). */
export async function pruneErrorGroups(organizationId: string, now = new Date()): Promise<void> {
  await prisma.hostingErrorGroup.deleteMany({ where: { organizationId, lastSeenAt: { lt: new Date(now.getTime() - ISSUE_RETENTION_MS) } } });
}

type Where = NonNullable<NonNullable<Parameters<typeof prisma.hostingErrorGroup.findMany>[0]>["where"]>;

/** The Errors view: one app's issues, newest sighting first by default. */
export async function appIssues(organizationId: string, appId: string, f: IssueFilters, now = new Date()) {
  const scope = await appSlots(organizationId, appId, f.environment);
  if (!scope) return null;
  const { environments, slotEnv, slotEnvId, slots } = scope;
  const since = new Date(now.getTime() - ISSUE_RETENTION_MS);
  const base: Where = { organizationId, slot: { in: slots }, lastSeenAt: { gte: since } };
  const and: Where[] = [];
  if (f.status !== "all") and.push({ status: f.status });
  for (const word of findWords(f.find)) and.push({ OR: [{ title: { contains: word, mode: "insensitive" } }, { sample: { contains: word, mode: "insensitive" } }] });
  const orderBy = f.sort === "count" ? [{ count: "desc" as const }, { lastSeenAt: "desc" as const }] : f.sort === "first" ? [{ firstSeenAt: "desc" as const }] : [{ lastSeenAt: "desc" as const }];

  const [rows, statuses, newToday] = slots.length ? await Promise.all([
    prisma.hostingErrorGroup.findMany({ where: { ...base, AND: and }, orderBy, take: ISSUE_PAGE }),
    prisma.hostingErrorGroup.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
    prisma.hostingErrorGroup.count({ where: { ...base, status: "open", firstSeenAt: { gte: new Date(now.getTime() - NEW_ISSUE_MS) } } }),
  ]) : [[], [], 0] as const;

  const fps = [...new Set(rows.map((r) => r.fingerprint))];
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const rolloutIds = [...new Set(rows.flatMap((r) => [r.firstRolloutId, r.lastRolloutId]).filter((x): x is string => !!x))];
  const userIds = [...new Set(rows.map((r) => r.statusBy).filter((x): x is string => !!x))];
  const [recent, releases, users] = await Promise.all([
    fps.length ? prisma.hostingRuntimeLog.groupBy({ by: ["slot", "fingerprint"], where: { organizationId, slot: { in: slots }, fingerprint: { in: fps }, at: { gte: dayAgo } }, _count: { _all: true } }).catch(() => []) : [],
    rolloutIds.length ? prisma.hostingRollout.findMany({ where: { id: { in: rolloutIds }, organizationId }, select: { id: true, commitSha: true } }).catch(() => []) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []) : [],
  ]);
  const recentOf = new Map(recent.map((r) => [`${r.slot}|${r.fingerprint}`, r._count._all]));
  const commitOf = new Map(releases.map((r) => [r.id, r.commitSha.slice(0, 7)]));
  const nameOf = new Map(users.map((u) => [u.id, u.name || u.email]));

  const counts = { open: 0, resolved: 0, ignored: 0, newToday };
  for (const s of statuses) if (s.status in counts) counts[s.status as IssueStatus] = s._count._all;
  return {
    environments,
    issues: rows.map((r) => ({
      id: r.id, title: r.title, sample: r.sample, fingerprint: r.fingerprint, status: r.status as IssueStatus,
      count: r.count, last24h: recentOf.get(`${r.slot}|${r.fingerprint}`) ?? 0,
      firstSeenAt: r.firstSeenAt.toISOString(), lastSeenAt: r.lastSeenAt.toISOString(), isNew: r.firstSeenAt.getTime() >= now.getTime() - NEW_ISSUE_MS,
      environment: slotEnv.get(r.slot) ?? "", environmentId: slotEnvId.get(r.slot) ?? "all",
      firstCommit: r.firstRolloutId ? commitOf.get(r.firstRolloutId) ?? null : null, lastCommit: r.lastRolloutId ? commitOf.get(r.lastRolloutId) ?? null : null,
      statusAt: r.statusAt?.toISOString() ?? null, statusBy: r.statusBy ? nameOf.get(r.statusBy) ?? "Someone" : null,
    })),
    counts,
    sentence: issuesSentence(counts),
  };
}

/** Resolve, ignore or reopen one issue of one app. A resolved issue that is printed again reopens and alerts. */
export async function setIssueStatus(ctx: { organizationId: string; userId: string }, appId: string, issueId: string, status: IssueStatus, now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ID_RE.test(appId) || !ID_RE.test(issueId)) return { ok: false, error: "issue_not_found" };
  const scope = await appSlots(ctx.organizationId, appId, "all");
  if (!scope) return { ok: false, error: "app_not_found" };
  const issue = await prisma.hostingErrorGroup.findFirst({ where: { id: issueId, organizationId: ctx.organizationId, slot: { in: scope.slots } }, select: { id: true, title: true, status: true, slot: true } });
  if (!issue) return { ok: false, error: "issue_not_found" };
  if (issue.status === status) return { ok: true };
  await prisma.hostingErrorGroup.update({ where: { id: issue.id }, data: { status, statusAt: now, statusBy: ctx.userId } });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.issue_status", subjectKind: "hosting_app", subjectId: appId, actorUserId: ctx.userId,
    summary: `${status === "open" ? "Reopened" : status === "resolved" ? "Resolved" : "Ignored"} error “${issue.title.slice(0, 120)}” in ${scope.slotEnv.get(issue.slot) ?? "an environment"}`,
    detailJson: { issueId: issue.id, from: issue.status, to: status },
  }).catch(() => undefined);
  return { ok: true };
}
