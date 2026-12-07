/**
 * Loads the 90 days of hourly samples and incidents that /status and /status/history.csv both
 * use, so the page and the download can never disagree. Returns null when the store can't be read.
 */
import { prisma } from "@/lib/db";
import { STATUS_HISTORY_DAYS, dailyBars, sampleOverall, type Verdict } from "./statusHistory";

export async function loadStatusHistory(now: Date) {
  try {
    const since = new Date(now.getTime() - STATUS_HISTORY_DAYS * 86_400_000);
    const [samples, incidents] = await Promise.all([
      prisma.statusSample.findMany({ where: { takenAt: { gte: since } }, select: { takenAt: true, overall: true, componentsJson: true }, orderBy: { takenAt: "asc" }, take: 2400 }),
      prisma.statusIncident.findMany({ where: { OR: [{ startedAt: { gte: since } }, { resolvedAt: null }] }, orderBy: { startedAt: "desc" }, take: 50, select: { id: true, title: true, impact: true, status: true, components: true, startedAt: true, resolvedAt: true, updates: { orderBy: { createdAt: "desc" }, select: { id: true, status: true, body: true, createdAt: true } } } }),
    ]);
    const bars = dailyBars(samples.map((s) => ({ takenAt: s.takenAt, overall: sampleOverall(s.overall as Verdict, s.componentsJson) })), incidents, now);
    return { bars, samples, incidents };
  } catch {
    return null;
  }
}
