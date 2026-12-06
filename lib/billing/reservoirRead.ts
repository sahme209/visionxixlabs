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
    const byDay = new Map<string, Record<string, number>>();
    for (const row of rows.slice(0, ROW_LIMIT)) {
      const day = row.createdAt.toISOString().slice(0, 10);
      const task = taskOf(row).replace(/^./, (c) => c.toUpperCase());
      const bucket = byDay.get(day) ?? {};
      bucket[task] = (bucket[task] ?? 0) + Math.max(0, row.billedCents);
      byDay.set(day, bucket);
    }
    return { days: [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, byTask]) => ({ day, byTask })), truncated: rows.length > ROW_LIMIT };
  } catch { return null; }
}
