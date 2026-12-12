import "server-only";
import { prisma } from "@/lib/db";
import { foldLastUse, UNUSED_DAYS, USE_EVENT_KINDS, USE_RECORD_ACTIONS, type LastUsed } from "./unusedAccess";

/**
 * Latest recorded use of each changing capability, per member, over the last 90 days.
 * Both audit tables must be read; if either can't be, the answer is null (unknown), never an empty map,
 * so nobody is called unused because a read failed.
 */
export async function readLastUse(organizationId: string, memberIdByUserId: Map<string, string>, now: Date): Promise<LastUsed | null> {
  const userIds = [...memberIdByUserId.keys()];
  if (userIds.length === 0) return {};
  const since = new Date(now.getTime() - UNUSED_DAYS * 86_400_000);
  try {
    const [events, records] = await Promise.all([
      prisma.auditEvent.groupBy({
        by: ["actorUserId", "kind"],
        where: { organizationId, kind: { in: USE_EVENT_KINDS }, actorUserId: { in: userIds }, outcome: { in: ["ok", "success"] }, createdAt: { gte: since } },
        _max: { createdAt: true },
      }),
      prisma.secureAuditRecord.groupBy({
        by: ["actorUserId", "action"],
        where: { organizationId, action: { in: USE_RECORD_ACTIONS }, actorUserId: { in: userIds }, outcome: "success", occurredAt: { gte: since } },
        _max: { occurredAt: true },
      }),
    ]);
    return foldLastUse(
      events.map((e) => ({ userId: e.actorUserId, kind: e.kind, at: e._max.createdAt })),
      records.map((r) => ({ userId: r.actorUserId, kind: r.action, at: r._max.occurredAt })),
      memberIdByUserId,
    );
  } catch {
    return null;
  }
}
