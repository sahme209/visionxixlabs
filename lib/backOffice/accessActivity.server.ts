import "server-only";
import { prisma } from "@/lib/db";
import { summarizeAccessActivity, type AccessActivity } from "./accessActivity";

const LIMIT = 2000;

/**
 * Reads the last 7 days of back_office.* audit rows. `activity` is null when the audit log can't
 * be read; `nowMs` is the moment the picture was taken, for "5 min ago" labels.
 */
export async function readAccessActivity(nowMs = Date.now()): Promise<{ activity: AccessActivity | null; nowMs: number }> {
  return { activity: await summarize(nowMs), nowMs };
}

async function summarize(nowMs: number): Promise<AccessActivity | null> {
  try {
    const rows = await prisma.auditLog.findMany({
      where: { action: { startsWith: "back_office." }, createdAt: { gte: new Date(nowMs - 7 * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: LIMIT + 1,
      select: { action: true, createdAt: true, metadata: true },
    });
    return summarizeAccessActivity(rows.slice(0, LIMIT), nowMs, { truncated: rows.length > LIMIT });
  } catch {
    return null;
  }
}
