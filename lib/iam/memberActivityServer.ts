import "server-only";

/** Records when a member last used a workspace (browser requests through currentContext). Best-effort. */
import { prisma } from "@/lib/db";
import { ACTIVITY_WRITE_INTERVAL_MS, activityWriteDue } from "./memberActivity";

const lastWritten = new Map<string, number>();
const MAX_TRACKED = 10_000;

/** Never throws and never delays the request: the write runs in the background, at most once per interval. */
export function recordMemberActivity(userId: string, organizationId: string, now = new Date()): void {
  const key = `${organizationId}\u0000${userId}`;
  const nowMs = now.getTime();
  if (!activityWriteDue(lastWritten.get(key), nowMs)) return;
  if (lastWritten.size >= MAX_TRACKED) lastWritten.clear();
  lastWritten.set(key, nowMs);
  void Promise.resolve()
    .then(() => prisma.orgMembership.updateMany({
      where: { userId, organizationId, acceptedAt: { not: null }, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date(nowMs - ACTIVITY_WRITE_INTERVAL_MS) } }] },
      data: { lastActiveAt: now },
    }))
    .catch(() => { lastWritten.delete(key); });
}
