/**
 * Paying-customer health over time (IO): reads the daily health watch snapshots
 * (`customer_health_snapshot`) of the last 30 days and hands them to the pure `healthHistory`.
 * Read-only. Null when the read fails, so the page says "not read" rather than showing an empty chart.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { HEALTH_SNAPSHOT_ACTION, readHealthSnapshot } from "./healthWatch";
import { HISTORY_DAYS, healthHistory, type DatedSnapshot, type HealthHistory } from "./healthHistory";

/** One snapshot a day is expected; this leaves room for re-runs without reading without limit. */
const MAX_SNAPSHOTS = 90;

export async function readHealthHistory(now = new Date()): Promise<HealthHistory | null> {
  try {
    const rows = await prisma.auditLog.findMany({
      where: { action: HEALTH_SNAPSHOT_ACTION, createdAt: { gte: new Date(now.getTime() - (HISTORY_DAYS + 1) * 86_400_000), lte: now } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, metadata: true },
      take: MAX_SNAPSHOTS,
    });
    const snapshots: DatedSnapshot[] = [];
    for (const r of rows) {
      const bands = readHealthSnapshot(r.metadata);
      if (bands) snapshots.push({ at: r.createdAt, bands });
    }
    return healthHistory(snapshots, now);
  } catch {
    return null;
  }
}
