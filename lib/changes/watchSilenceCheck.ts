import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { QUIET_AFTER_DAYS, silentWatchesToAnnounce, watchHealth } from "./watchHealth";

const MAX_ENVIRONMENTS = 5000;

/**
 * The daily pass: find watched cloud accounts (environments tagged `cloud:`) whose audit-log feed has gone
 * silent, and announce each once per silence (`change.watch_silent`), so a broken feed is not mistaken for a
 * quiet, safe account.
 */
export async function checkSilentWatches(now = new Date()): Promise<{ watched: number; silent: number; announced: number }> {
  const rows = await prisma.environment.findMany({
    where: { tags: { isEmpty: false } },
    select: { id: true, name: true, tags: true, organizationId: true, updatedAt: true },
    take: MAX_ENVIRONMENTS,
  });
  const environments = rows.filter((e) => e.tags.some((t) => t.startsWith("cloud:") && t.length > "cloud:".length));
  if (environments.length === 0) return { watched: 0, silent: 0, announced: 0 };
  const ids = environments.map((e) => e.id);
  const [seen, announcedRows] = await Promise.all([
    prisma.observedChange.groupBy({ by: ["environmentId"], where: { environmentId: { in: ids } }, _max: { occurredAt: true } }),
    prisma.auditEvent.groupBy({ by: ["subjectId"], where: { kind: "change.watch_silent", subjectKind: "environment", subjectId: { in: ids } }, _max: { createdAt: true } }),
  ]);
  const lastSeen = new Map<string, Date>();
  for (const s of seen) if (s.environmentId && s._max.occurredAt) lastSeen.set(s.environmentId, s._max.occurredAt);
  const lastAnnouncedAt = new Map<string, Date>();
  for (const a of announcedRows) if (a._max.createdAt) lastAnnouncedAt.set(a.subjectId, a._max.createdAt);
  const watches = watchHealth(environments, lastSeen, now);
  const due = silentWatchesToAnnounce(watches, { updatedAt: new Map(environments.map((e) => [e.id, e.updatedAt])), lastAnnouncedAt }, now);
  const orgOf = new Map(environments.map((e) => [e.id, e.organizationId]));
  for (const w of due) {
    const organizationId = orgOf.get(w.environmentId)!;
    const summary = w.state === "never"
      ? `No audit-log changes have ever reached V19 for ${w.environment} (${w.accounts.join(", ")}). Check the change watch is set up.`
      : `No audit-log changes have reached V19 for ${w.environment} (${w.accounts.join(", ")}) in over ${QUIET_AFTER_DAYS} days. Check the change watch is still sending.`;
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "change.watch_silent", subjectKind: "environment", subjectId: w.environmentId, outcome: "error", summary, actorUserId: null, detailJson: { accounts: w.accounts, state: w.state, lastSeenAt: w.lastSeenAt } }); } catch { /* best-effort */ }
    try { await dispatchWebhookEvent({ organizationId, eventKind: "change.watch_silent", data: { environmentId: w.environmentId, environment: w.environment, accounts: w.accounts, state: w.state, lastSeenAt: w.lastSeenAt }, fireImmediately: true }); } catch { /* best-effort */ }
  }
  return { watched: watches.length, silent: watches.filter((w) => w.state !== "receiving").length, announced: due.length };
}
