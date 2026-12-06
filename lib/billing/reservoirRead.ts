/**
 * Reads what the Reservoir picture needs besides the allowance itself: this UTC month's recorded AI spend
 * per day, split by task. Pending and settled spend both count, as they do against the allowance.
 * Read-only. Returns null when usage could not be read, so nothing is drawn rather than an estimate.
 */
import { prisma } from "@/lib/db";
import { taskOf } from "./aiCostByTask";
import type { RvDay } from "./reservoir";

const ROW_LIMIT = 20_000;

export async function readReservoirDays(organizationId: string, now = new Date()): Promise<{ days: RvDay[]; truncated: boolean } | null> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  try {
    const rows = await prisma.usageEvent.findMany({ where: { organizationId, eventKind: "ai_invocation", billedCents: { gt: 0 }, createdAt: { gte: monthStart } }, orderBy: { createdAt: "desc" }, take: ROW_LIMIT + 1, select: { eventKind: true, billedCents: true, createdAt: true, metadata: true } });
    const byDay = new Map<string, RvDay & { calls: number; byHour: Record<string, number> }>();
    for (const row of rows.slice(0, ROW_LIMIT)) {
      const iso = row.createdAt.toISOString();
      const day = iso.slice(0, 10);
      const task = taskOf(row).replace(/^./, (c) => c.toUpperCase());
      const cents = Math.max(0, row.billedCents);
      const bucket = byDay.get(day) ?? { day, byTask: {}, calls: 0, byHour: {} };
      bucket.byTask[task] = (bucket.byTask[task] ?? 0) + cents;
      // For the close-up of one day: how many calls, the first and last one to the second, and cents per UTC hour.
      bucket.calls += 1;
      bucket.byHour[iso.slice(11, 13)] = (bucket.byHour[iso.slice(11, 13)] ?? 0) + cents;
      if (!bucket.firstAt || iso < bucket.firstAt) bucket.firstAt = iso;
      if (!bucket.lastAt || iso > bucket.lastAt) bucket.lastAt = iso;
      byDay.set(day, bucket);
    }
    return { days: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)), truncated: rows.length > ROW_LIMIT };
  } catch { return null; }
}
