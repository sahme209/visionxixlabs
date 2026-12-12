import "server-only";
import { prisma } from "@/lib/db";
import { summarizeAccessActivity, type AccessActivity } from "./accessActivity";

const LIMIT = 2000;

/**
 * Reads the last 7 days of back_office.* audit rows (refusals and lock changes first, then visits). `activity` is null when the audit log can't
 * be read; `nowMs` is the moment the picture was taken, for "5 min ago" labels.
 */
export async function readAccessActivity(nowMs = Date.now()): Promise<{ activity: AccessActivity | null; nowMs: number }> {
  return { activity: await summarize(nowMs), nowMs };
}

async function summarize(nowMs: number): Promise<AccessActivity | null> {
  try {
    const since = { gte: new Date(nowMs - 7 * 86_400_000) };
    const select = { id: true, action: true, createdAt: true, metadata: true } as const;
    const orderBy = { createdAt: "desc" } as const;
    // Every page the owner opens writes a "granted" row, so a busy week of the owner's own visits
    // would push refusals and lock changes out of one newest-first read. Read the rows that matter
    // on their own first; the owner's visits only fill what room is left in the picture.
    const [changes, refused, visits] = await Promise.all([
      prisma.auditLog.findMany({ where: { action: { startsWith: "back_office.", not: "back_office.access" }, createdAt: since }, orderBy, take: LIMIT + 1, select }),
      prisma.auditLog.findMany({ where: { action: "back_office.access", createdAt: since, metadata: { path: ["outcome"], equals: "refused" } }, orderBy, take: LIMIT + 1, select }),
      prisma.auditLog.findMany({ where: { action: "back_office.access", createdAt: since }, orderBy, take: LIMIT + 1, select }),
    ]);
    const seen = new Set<string>();
    const rows = [...changes.slice(0, LIMIT), ...refused.slice(0, LIMIT), ...visits.slice(0, LIMIT)].filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
    // Only a cut in refusals or lock changes hides something the owner needs; cut visits just thin the strip.
    return summarizeAccessActivity(rows, nowMs, { truncated: changes.length > LIMIT || refused.length > LIMIT, visitsTruncated: visits.length > LIMIT });
  } catch {
    return null;
  }
}
