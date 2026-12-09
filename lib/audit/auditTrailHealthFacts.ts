import "server-only";

import { prisma } from "@/lib/db";
import { AUDIT_STREAM_SETTLE_MS } from "./auditStream";
import { WAITING_CAP, type AthFacts, type AthStream } from "./auditTrailHealth";

const earliest = (a: Date | null, b: Date | null) => (a && b ? (a < b ? a : b) : a ?? b);

/** Events after a stream's cursor that are ready to send: how many (capped) and the oldest one's time. */
async function waitingFor(organizationId: string, cursorAt: Date, until: Date): Promise<{ waiting: number; oldestWaitingAt: Date | null }> {
  const secureWhere = { organizationId, occurredAt: { gt: cursorAt, lte: until } };
  const eventWhere = { organizationId, createdAt: { gt: cursorAt, lte: until } };
  const [secure, events, firstSecure, firstEvent] = await Promise.all([
    prisma.secureAuditRecord.count({ where: secureWhere, take: WAITING_CAP }),
    prisma.auditEvent.count({ where: eventWhere, take: WAITING_CAP }),
    prisma.secureAuditRecord.findFirst({ where: secureWhere, orderBy: { occurredAt: "asc" }, select: { occurredAt: true } }),
    prisma.auditEvent.findFirst({ where: eventWhere, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
  ]);
  return { waiting: Math.min(WAITING_CAP, secure + events), oldestWaitingAt: earliest(firstSecure?.occurredAt ?? null, firstEvent?.createdAt ?? null) };
}

/**
 * Facts for audit trail health (lib/audit/auditTrailHealth.ts). Never throws: null when streams, the
 * retention policy or the seals can't be read (the panel is then hidden, never shown as fine). A stream's
 * backlog that can't be counted is left unknown (null) rather than shown as zero. Events at the cursor's
 * exact time are counted as sent, so the count can be a few low; it never counts sent events.
 */
export async function readAuditTrailHealthFacts(organizationId: string, now = new Date()): Promise<AthFacts | null> {
  try {
    const [streams, retention, seal, evidence] = await Promise.all([
      prisma.auditStream.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 20, select: { name: true, kind: true, enabled: true, consecutiveFailures: true, lastError: true, lastDeliveredAt: true, createdAt: true, cursorAt: true } }),
      prisma.auditRetentionPolicy.findUnique({ where: { organizationId }, select: { retentionDays: true, requireStreamed: true, lastRunAt: true, lastRunStoppedBy: true } }),
      prisma.auditSeal.findFirst({ where: { organizationId }, orderBy: { sequence: "desc" }, select: { toCreatedAt: true } }),
      // Evidence schedules are judged only when read; a failed read leaves them unknown (null), never fine.
      prisma.evidenceSchedule.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 20, select: { name: true, enabled: true, nextRunAt: true, lastStatus: true, lastError: true, destinationStream: true } }).catch(() => null),
    ]);
    const sealedThrough = seal?.toCreatedAt ?? null;
    const after = sealedThrough ? { gt: sealedThrough } : undefined;
    const [firstEvent, firstRecord] = await Promise.all([
      prisma.auditEvent.findFirst({ where: { organizationId, ...(after ? { createdAt: after } : {}) }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      prisma.secureAuditRecord.findFirst({ where: { organizationId, ...(after ? { createdAt: after } : {}) }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    ]);
    const until = new Date(now.getTime() - AUDIT_STREAM_SETTLE_MS);
    const withBacklog: AthStream[] = await Promise.all(streams.map(async ({ cursorAt, ...s }) => {
      if (!s.enabled) return { ...s, waiting: null, oldestWaitingAt: null };
      try { return { ...s, ...(await waitingFor(organizationId, cursorAt, until)) }; } catch { return { ...s, waiting: null, oldestWaitingAt: null }; }
    }));
    return { streams: withBacklog, retention, sealedThrough, oldestUnsealedAt: earliest(firstEvent?.createdAt ?? null, firstRecord?.createdAt ?? null), evidence };
  } catch {
    return null;
  }
}
