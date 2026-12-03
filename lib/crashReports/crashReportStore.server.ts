/**
 * IO boundary for opt-in desktop crash reports. Validation and scrubbing are
 * the pure kernel in ./crashReport; this file only stores and reads.
 */

import { prisma } from "@/lib/db";
import { crashFingerprint, validateCrashReport, type CrashReportPayload } from "./crashReport";

/** Keep at most this many copies of one bug per hour, so a crash loop cannot flood storage. */
export const MAX_REPORTS_PER_FINGERPRINT_PER_HOUR = 20;
/** Reports older than this are removed when new ones arrive. */
export const CRASH_REPORT_RETENTION_DAYS = 90;

export type StoreCrashReportOutcome =
  | { outcome: "stored"; fingerprint: string }
  | { outcome: "duplicate_suppressed"; fingerprint: string }
  | { outcome: "rejected"; reason: string }
  | { outcome: "unavailable" };

export async function storeCrashReport(input: unknown, now = new Date()): Promise<StoreCrashReportOutcome> {
  const checked = validateCrashReport(input, now);
  if (!checked.ok) return { outcome: "rejected", reason: checked.reason };
  const report: CrashReportPayload = checked.report;
  const fingerprint = crashFingerprint(report);
  try {
    const recent = await prisma.desktopCrashReport.count({ where: { fingerprint, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
    if (recent >= MAX_REPORTS_PER_FINGERPRINT_PER_HOUR) return { outcome: "duplicate_suppressed", fingerprint };
    await prisma.desktopCrashReport.create({ data: { fingerprint, ...report, stack: report.stack, occurredAt: new Date(report.occurredAt) } });
    try {
      await prisma.desktopCrashReport.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - CRASH_REPORT_RETENTION_DAYS * 86_400_000) } } });
    } catch { /* best-effort retention */ }
    return { outcome: "stored", fingerprint };
  } catch {
    return { outcome: "unavailable" };
  }
}

export interface CrashGroup {
  fingerprint: string;
  kind: string;
  message: string;
  topFrame: string | null;
  count: number;
  firstSeen: string;
  lastSeen: string;
  versions: string[];
  platforms: string[];
  views: string[];
}

/** Founder view: crash groups from the last `days` days, most frequent first. */
export async function readCrashGroups(days = 30, now = new Date()): Promise<CrashGroup[] | null> {
  try {
    const rows = await prisma.desktopCrashReport.findMany({
      where: { createdAt: { gte: new Date(now.getTime() - days * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: 2000,
      select: { fingerprint: true, kind: true, message: true, stack: true, appVersion: true, platform: true, view: true, createdAt: true },
    });
    const groups = new Map<string, CrashGroup>();
    for (const row of rows) {
      const at = row.createdAt.toISOString();
      const stack = Array.isArray(row.stack) ? row.stack.map(String) : [];
      const group = groups.get(row.fingerprint) ?? { fingerprint: row.fingerprint, kind: row.kind, message: row.message, topFrame: stack[0] ?? null, count: 0, firstSeen: at, lastSeen: at, versions: [], platforms: [], views: [] };
      group.count++;
      if (at < group.firstSeen) group.firstSeen = at;
      if (at > group.lastSeen) group.lastSeen = at;
      if (!group.versions.includes(row.appVersion)) group.versions.push(row.appVersion);
      if (!group.platforms.includes(row.platform)) group.platforms.push(row.platform);
      if (!group.views.includes(row.view)) group.views.push(row.view);
      groups.set(row.fingerprint, group);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen));
  } catch {
    return null;
  }
}
