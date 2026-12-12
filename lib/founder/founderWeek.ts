/**
 * Reads the numbers for the founder's week in review: the last 7 days and the 7 before. Read-only;
 * a failed read returns null so the page says so instead of guessing.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { SUPPORT_SOURCES } from "./supportOverview";
import { readFounderDoc } from "./founderDocs";
import { contactedBetween, OUTREACH_LOG_DOC, readOutreachLog, type OutreachLog } from "./outreachLog";
import { readCustomers } from "./founderWorkspace";
import { outreachOutcomes } from "./outreachOutcomes";
import { weekReview, type NotesWorked, type WeekCounts, type WeekReview } from "./weekReview";

const DAY = 86_400_000;
const PAID = ["paid", "partially_refunded", "refunded"];

async function countsBetween(gte: Date, lt: Date, firstPaid: Map<string, Date>, firstMember: Map<string, Date>, log: OutreachLog): Promise<WeekCounts> {
  const at = { gte, lt };
  const [addOns, settlements, supporters, refundsAddOns, refundsSupporters, deployments, failed, aiCalls, activeU, activeD, support, escalated, incidents, automatic] = await Promise.all([
    prisma.addOnPurchase.aggregate({ where: { status: { in: PAID }, createdAt: at }, _sum: { pricePaidCents: true } }),
    prisma.aIUsageBillingSettlement.aggregate({ where: { status: "submitted", submittedAt: at }, _sum: { amountCents: true } }),
    prisma.foundingSupporterPurchase.aggregate({ where: { status: { in: PAID }, createdAt: at }, _sum: { amountCents: true } }),
    prisma.addOnPurchase.aggregate({ where: { refundedAt: at }, _sum: { refundedAmountCents: true } }),
    prisma.foundingSupporterPurchase.aggregate({ where: { refundedAt: at }, _sum: { refundedAmountCents: true } }),
    prisma.deploymentExecution.count({ where: { createdAt: at } }),
    prisma.deploymentExecution.count({ where: { createdAt: at, conclusion: "failure" } }),
    prisma.usageEvent.count({ where: { createdAt: at } }),
    prisma.usageEvent.groupBy({ by: ["organizationId"], where: { createdAt: at } }),
    prisma.deploymentExecution.groupBy({ by: ["organizationId"], where: { createdAt: at } }),
    prisma.lead.count({ where: { source: { in: Object.keys(SUPPORT_SOURCES) }, createdAt: at } }),
    prisma.auditLog.count({ where: { action: "support_escalated", createdAt: at } }),
    prisma.deploymentIncident.count({ where: { reportedAt: at } }),
    prisma.auditLog.count({ where: { actor: "system", createdAt: at } }),
  ]);
  const inRange = (m: Map<string, Date>) => [...m.values()].filter((d) => d >= gte && d < lt).length;
  const refundedCents = (refundsAddOns._sum.refundedAmountCents ?? 0) + (refundsSupporters._sum.refundedAmountCents ?? 0);
  return {
    newWorkspaces: inRange(firstMember),
    activeWorkspaces: new Set([...activeU, ...activeD].map((r) => r.organizationId)).size,
    firstTimePayers: inRange(firstPaid),
    netCents: (addOns._sum.pricePaidCents ?? 0) + (settlements._sum.amountCents ?? 0) + (supporters._sum.amountCents ?? 0) - refundedCents,
    refundedCents,
    deployments, failedDeployments: failed, aiCalls,
    supportConversations: support, passedToYou: escalated, incidentsOpened: incidents, automaticActions: automatic,
    accountsReached: contactedBetween(log, gte, lt),
  };
}

export async function readWeekReview(now = new Date()): Promise<WeekReview | null> {
  try {
    const [members, paidAddOns, paidUsage, logDoc, customers] = await Promise.all([
      prisma.orgMembership.groupBy({ by: ["organizationId"], _min: { createdAt: true } }),
      prisma.addOnPurchase.groupBy({ by: ["organizationId"], where: { status: { in: PAID } }, _min: { createdAt: true } }),
      prisma.aIUsageBillingSettlement.groupBy({ by: ["organizationId"], where: { status: "submitted" }, _min: { createdAt: true } }),
      // A missing or unreadable outreach log counts as no notes, not as a failed week.
      readFounderDoc(OUTREACH_LOG_DOC).catch(() => null),
      // Without customer records, how the notes turned out is not known, so no line is shown.
      readCustomers(now).catch(() => null),
    ]);
    const log = readOutreachLog(logDoc?.document ?? null);
    const firstMember = new Map(members.flatMap((m) => (m._min.createdAt ? [[m.organizationId, m._min.createdAt] as const] : [])));
    const firstPaid = new Map<string, Date>();
    for (const r of [...paidAddOns, ...paidUsage]) { const d = r._min.createdAt; if (d && (!firstPaid.get(r.organizationId) || d < firstPaid.get(r.organizationId)!)) firstPaid.set(r.organizationId, d); }
    const w1 = new Date(now.getTime() - 7 * DAY), w2 = new Date(now.getTime() - 14 * DAY);
    const [thisWeek, lastWeek] = await Promise.all([countsBetween(w1, now, firstPaid, firstMember, log), countsBetween(w2, w1, firstPaid, firstMember, log)]);
    const notesWorked: NotesWorked | null = logDoc && customers ? outreachOutcomes(log, customers, now) : null;
    return weekReview(thisWeek, lastWeek, now, notesWorked);
  } catch {
    return null;
  }
}
