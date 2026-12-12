import { prisma } from "@/lib/db";
import type { CockpitReviewQueue } from "./reviewQueueItems";
import { ALERT_REVIEW_KIND, ALERT_REVIEW_SUBJECT } from "@/lib/security/alertReview";
import { ALERT_LIST_DAYS } from "@/lib/security/securityAlertService";

export type { CockpitReviewQueue } from "./reviewQueueItems";

async function count(read: () => Promise<number>): Promise<number | undefined> {
  try { return await read(); } catch { return undefined; }
}

/**
 * Security alerts of the last 30 days that have no check yet (lib/security/alertReview.ts), the same
 * window and rule as Settings → Security → Security alerts. Undefined when either read fails.
 */
export async function readUncheckedSecurityAlerts(organizationId: string, now = new Date()): Promise<{ total: number; high: number } | undefined> {
  try {
    const since = new Date(now.getTime() - ALERT_LIST_DAYS * 86_400_000);
    const alerts = await prisma.securityAlert.findMany({ where: { organizationId, occurredAt: { gte: since } }, select: { id: true, severity: true }, orderBy: { occurredAt: "desc" }, take: 100 });
    if (!alerts.length) return { total: 0, high: 0 };
    const checks = await prisma.auditEvent.findMany({ where: { organizationId, kind: ALERT_REVIEW_KIND, subjectKind: ALERT_REVIEW_SUBJECT, subjectId: { in: alerts.map((a) => a.id) } }, select: { subjectId: true }, distinct: ["subjectId"] });
    const checked = new Set(checks.map((c) => c.subjectId));
    const open = alerts.filter((a) => !checked.has(a.id));
    return { total: open.length, high: open.filter((a) => a.severity === "high").length };
  } catch { return undefined; }
}

/**
 * Reads every queue; a failed read leaves that count undefined and never blocks the page.
 * `securityAlerts` is read only when the viewer is an owner or admin of the workspace (they alone can see alerts).
 */
export async function readReviewQueue(organizationId: string, now = new Date(), opts: { securityAlerts?: boolean } = {}): Promise<CockpitReviewQueue> {
  const [unexplainedChanges, deployApprovals, mergeApprovals, bypassApprovals, settingsChanges, agentActions, gatewayRequests, policyChanges, batchChanges, tickets, standard, accessRequests, releasePauses] = await Promise.all([
    // Same rule as the Changes page and the desktop app (needsReview): not explained by V19 and not yet reviewed.
    count(() => prisma.observedChange.count({ where: { organizationId, explained: false, acknowledgedAt: null } })),
    // Secret, flag and settings changes reuse deploy approvals under a "change:" pseudo-repository; they are counted on their own.
    // Deploys, merges (with V19 Code merge-rule exceptions) and emergency bypasses are told apart, so the bell never calls a merge a deploy.
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now }, kind: { notIn: ["merge", "exception", "bypass", "change"] }, NOT: { repositoryFullName: { startsWith: "change:" } } } })),
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now }, kind: { in: ["merge", "exception"] }, NOT: { repositoryFullName: { startsWith: "change:" } } } })),
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now }, kind: "bypass", NOT: { repositoryFullName: { startsWith: "change:" } } } })),
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now }, repositoryFullName: { startsWith: "change:" } } })),
    count(() => prisma.agentActionProposal.count({ where: { organizationId, status: "proposed" } })),
    // Emergency changes made while V19 was unreachable wait here for their after-the-fact review too.
    count(() => prisma.agentGatewayRequest.count({ where: { organizationId, status: { in: ["pending", "emergency_unreviewed"] } } })),
    count(() => prisma.policyChangeRequest.count({ where: { organizationId, status: "pending" } })),
    count(() => prisma.batchFlowChange.count({ where: { organizationId, status: "pending" } })),
    count(() => prisma.v19ChangeTicket.count({ where: { organizationId, state: "awaiting_approval" } })),
    count(() => prisma.v19StandardChange.count({ where: { organizationId, state: "proposed" } })),
    count(() => prisma.privilegedAccessGrant.count({ where: { organizationId, status: "pending" } })),
    count(() => prisma.deployReleaseRun.count({ where: { organizationId, status: "waiting" } })),
  ]);
  // Tickets and standard changes settle on the same page; unknown if either read failed, never a partial count.
  const changeTickets = tickets === undefined || standard === undefined ? undefined : tickets + standard;
  const alerts = opts.securityAlerts ? await readUncheckedSecurityAlerts(organizationId, now) : undefined;
  return { unexplainedChanges, securityAlerts: alerts?.total, securityAlertsHigh: alerts?.high, deployApprovals, mergeApprovals, bypassApprovals, settingsChanges, agentActions, gatewayRequests, policyChanges, batchChanges, changeTickets, accessRequests, releasePauses };
}
