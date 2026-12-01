/**
 * Running the business: money operations, platform health and the owner's to-do list, across
 * every workspace. Founder-only: callers must have passed the founder gate. Each part is read on
 * its own; a part that cannot be read is null, never an estimate.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { failurePct, type MoneyOps, type PlatformHealth } from "./operations";
import { readChecklistState, type ChecklistState } from "./ownerChecklist";

const DAY = 86_400_000;
const safe = async <T>(read: () => Promise<T>): Promise<T | null> => { try { return await read(); } catch { return null; } };
const OPEN_DISPUTE_STATES = ["inquiry", "held"];

export interface FounderOperations {
  generatedAt: string;
  money: MoneyOps | null;
  platform: PlatformHealth | null;
  checklist: { state: ChecklistState; version: number } | null;
}

export async function readFounderOperations(now = new Date()): Promise<FounderOperations> {
  const d7 = new Date(now.getTime() - 7 * DAY), d30 = new Date(now.getTime() - 30 * DAY), in7 = new Date(now.getTime() + 7 * DAY);
  const [money, platform, checklist] = await Promise.all([
    safe(async (): Promise<MoneyOps> => {
      const [invoices, pastDue, trials, cancelling, addOnRefunds, supporterRefunds, disputes, lost, lastEvent, events7] = await Promise.all([
        prisma.creditInvoice.findMany({ where: { status: "open", livemode: true }, select: { amountCents: true, dueAt: true }, take: 5_000 }),
        prisma.tenantBillingPlan.count({ where: { status: "past_due" } }),
        prisma.tenantBillingPlan.count({ where: { status: "trialing", trialEndsAt: { gte: now, lte: in7 } } }),
        prisma.tenantBillingPlan.count({ where: { cancelAtPeriodEnd: true, status: { in: ["active", "trialing", "past_due"] } } }),
        prisma.addOnPurchase.findMany({ where: { refundedAt: { gte: d30 }, refundedAmountCents: { gt: 0 } }, select: { refundedAmountCents: true }, take: 5_000 }),
        prisma.foundingSupporterPurchase.findMany({ where: { refundedAt: { gte: d30 }, refundedAmountCents: { gt: 0 } }, select: { refundedAmountCents: true }, take: 5_000 }),
        prisma.automaticAICreditDispute.findMany({ where: { state: { in: OPEN_DISPUTE_STATES } }, select: { amountCents: true }, take: 1_000 }),
        prisma.automaticAICreditDispute.count({ where: { state: "lost" } }),
        prisma.stripeBillingEvent.findFirst({ orderBy: { processedAt: "desc" }, select: { processedAt: true } }),
        prisma.stripeBillingEvent.groupBy({ by: ["type"], where: { processedAt: { gte: d7 } }, _count: { _all: true } }),
      ]);
      const overdue = invoices.filter((i) => i.dueAt < now);
      const refunds = [...addOnRefunds, ...supporterRefunds];
      return {
        openInvoices: invoices.length, openInvoiceCents: invoices.reduce((t, i) => t + i.amountCents, 0),
        overdueInvoices: overdue.length, overdueInvoiceCents: overdue.reduce((t, i) => t + i.amountCents, 0),
        pastDuePlans: pastDue, trialsEndingSoon: trials, cancellingPlans: cancelling,
        refunds30: refunds.length, refunds30Cents: refunds.reduce((t, r) => t + r.refundedAmountCents, 0),
        openDisputes: disputes.length, openDisputeCents: disputes.reduce((t, d) => t + d.amountCents, 0), lostDisputes: lost,
        lastStripeEventAt: lastEvent?.processedAt.toISOString() ?? null,
        stripeEvents7: events7.reduce((t, e) => t + e._count._all, 0),
        stripeEventTypes7: events7.map((e) => ({ type: e.type, count: e._count._all })).sort((a, b) => b.count - a.count).slice(0, 8),
      };
    }),
    safe(async (): Promise<PlatformHealth> => {
      const [byConclusion, incidents, statusOpen, attempts, delivered, gaveUp, streams, failingStreams] = await Promise.all([
        prisma.deploymentExecution.groupBy({ by: ["conclusion"], where: { createdAt: { gte: d7 } }, _count: { _all: true } }),
        prisma.deploymentIncident.groupBy({ by: ["severity"], where: { status: "open" }, _count: { _all: true } }),
        prisma.statusIncident.count({ where: { status: { not: "resolved" } } }),
        prisma.webhookDelivery.count({ where: { createdAt: { gte: d7 } } }),
        prisma.webhookDelivery.count({ where: { createdAt: { gte: d7 }, outcomeKind: "delivered" } }),
        prisma.webhookDelivery.count({ where: { createdAt: { gte: d7 }, status: "deadletter" } }),
        prisma.auditStream.count({ where: { enabled: true } }),
        prisma.auditStream.count({ where: { enabled: true, consecutiveFailures: { gt: 0 } } }),
      ]);
      const conclusions = byConclusion.map((c) => ({ conclusion: c.conclusion ?? "still running", count: c._count._all })).sort((a, b) => b.count - a.count);
      const total = conclusions.reduce((t, c) => t + c.count, 0);
      const failed = conclusions.filter((c) => c.conclusion === "failure").reduce((t, c) => t + c.count, 0);
      const finished = conclusions.filter((c) => c.conclusion !== "still running").reduce((t, c) => t + c.count, 0);
      return {
        deployments7: total, deploymentsFailed7: failed, deploymentFailurePct: failurePct(failed, finished), byConclusion7: conclusions,
        openDeploymentIncidents: incidents.map((i) => ({ severity: i.severity, count: i._count._all })),
        openStatusIncidents: statusOpen,
        webhookAttempts7: attempts, webhookDelivered7: delivered, webhookGaveUp7: gaveUp,
        auditStreams: streams, auditStreamsFailing: failingStreams,
      };
    }),
    safe(async () => {
      const row = await prisma.founderBlueprint.findUnique({ where: { id: "owner-checklist" }, select: { document: true, version: true } });
      return { state: readChecklistState(row?.document), version: row?.version ?? 0 };
    }),
  ]);
  return { generatedAt: now.toISOString(), money, platform, checklist };
}
