import "server-only";

import { prisma } from "@/lib/db";
import { WAIT_DAYS, type AwApproval, type AwFacts } from "./approvalWaits";

const LIMIT = 2000;

/** Approvals as stored ([{ userId, at }]); anything malformed is left out rather than guessed. */
export function parseApprovals(raw: unknown): AwApproval[] {
  if (!Array.isArray(raw)) return [];
  const out: AwApproval[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object") continue;
    const { userId, at } = a as { userId?: unknown; at?: unknown };
    if (typeof userId !== "string" || !userId || (typeof at !== "string" && !(at instanceof Date))) continue;
    const when = new Date(at);
    if (!Number.isNaN(when.getTime())) out.push({ userId, at: when });
  }
  return out;
}

/**
 * Facts for approval waits (lib/releaseops/approvalWaits.ts). Never throws: null when requests or environments
 * can't be read (the panel is then hidden, never shown as fine). Emergency bypass requests are left out.
 */
export async function readApprovalWaitsFacts(organizationId: string, now = new Date()): Promise<AwFacts | null> {
  try {
    const since = new Date(now.getTime() - WAIT_DAYS * 86_400_000);
    const [requests, environments] = await Promise.all([
      prisma.deployApprovalRequest.findMany({ where: { organizationId, createdAt: { gte: since }, kind: { not: "bypass" } }, orderBy: { createdAt: "desc" }, take: LIMIT, select: { id: true, environmentId: true, requestedBy: true, requiredApprovals: true, approvals: true, status: true, createdAt: true, expiresAt: true } }),
      prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true }, take: 500 }),
    ]);
    const parsed = requests.map((r) => ({ id: r.id, environmentId: r.environmentId, requestedBy: r.requestedBy, required: r.requiredApprovals, approvals: parseApprovals(r.approvals), status: r.status, createdAt: r.createdAt, expiresAt: r.expiresAt }));
    const ids = [...new Set(parsed.flatMap((r) => [r.requestedBy, ...r.approvals.map((a) => a.userId)]))];
    const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
    const labels: Record<string, string> = {};
    for (const u of users) labels[u.id] = u.name || u.email || "A member";
    return { environments, requests: parsed, labels, capped: requests.length >= LIMIT };
  } catch {
    return null;
  }
}
