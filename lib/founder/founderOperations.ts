/**
 * Running the business: money operations, platform health and the owner's to-do list, across
 * every workspace. Founder-only: callers must have passed the founder gate. Each part is read on
 * its own; a part that cannot be read is null, never an estimate.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { failurePct, rankHealth, workspaceHealth, type MoneyOps, type PlatformHealth, type WorkspaceHealth } from "./operations";
import { readChecklistState, type ChecklistState } from "./ownerChecklist";
import { departmentCost, validateBlueprint } from "./blueprint";
import { DEFAULT_BLUEPRINT } from "./defaultBlueprint";
import { summarizeReleases, type RawRelease, type ReleaseSummary } from "./releases";
import { NOTICE_KIND, billingFollowUps, noticesByWorkspace, type BillingFollowUp } from "./billingFollowUps";
import { followUps, leadDetails, leadSupportState, readFollowUpState, type LeadFollowUp } from "./leadFollowUps";
import { compareVersions, rolloutState, type RolloutState } from "@/lib/desktop/updateRollout";
import { readRolloutFile } from "@/lib/desktop/updateFeed";

/** First desktop release whose installs update themselves; earlier releases are download-only. */
export const FIRST_SELF_UPDATING_VERSION = "0.1.34";

const RELEASE_REPO = `${process.env.AXIOM_DESKTOP_REPO_OWNER ?? "sahme209"}/${process.env.AXIOM_DESKTOP_REPO_NAME ?? "axiom-releases"}`;

/** The live website build, from the hosting platform's own build variables. */
function liveBuild(): { commit: string | null; ref: string | null; deploymentId: string | null } {
  return { commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, ref: process.env.VERCEL_GIT_COMMIT_REF ?? null, deploymentId: process.env.VERCEL_DEPLOYMENT_ID ?? null };
}

async function readReleases(now: Date): Promise<ReleaseSummary> {
  const res = await fetch(`https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=30`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "v19-founder-console" },
    cache: "no-store", signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`releases_${res.status}`);
  return summarizeReleases((await res.json()) as RawRelease[], now);
}

const DAY = 86_400_000;
const safe = async <T>(read: () => Promise<T>): Promise<T | null> => { try { return await read(); } catch { return null; } };
const OPEN_DISPUTE_STATES = ["inquiry", "held"];

export interface FounderOperations {
  generatedAt: string;
  money: MoneyOps | null;
  platform: PlatformHealth | null;
  checklist: { state: ChecklistState; version: number } | null;
  /** Workspaces most worth a look first, with counts per health band across all of them. */
  customers: { rows: WorkspaceHealth[]; bands: Record<WorkspaceHealth["band"], number>; payingAtRisk: number } | null;
  /** Desktop releases customers download, from the public release repository. */
  releases: ReleaseSummary | null;
  /** In-app update rollout per recent version (self-updating versions only), from the rollout file. */
  updateRollout: Record<string, RolloutState> | null;
  website: { commit: string | null; ref: string | null; deploymentId: string | null };
  /** Monthly costs: tools and paid time entered on the operations map, plus recorded AI provider cost and revenue. */
  costs: { mappedToolsCents: number; mappedLaborCents: number; mapSaved: boolean; aiProviderCost30Cents: number; revenue30Cents: number } | null;
  /** Contact requests from the last 30 days, waiting ones first, with the version of the answered list. */
  leads: { rows: LeadFollowUp[]; version: number; waitingOverDay: number } | null;
  /** The invoices, failed cards, trials and cancellations behind the money totals, most urgent first. */
  billing: BillingFollowUp[] | null;
}

export async function readFounderOperations(now = new Date()): Promise<FounderOperations> {
  const d7 = new Date(now.getTime() - 7 * DAY), d30 = new Date(now.getTime() - 30 * DAY), in7 = new Date(now.getTime() + 7 * DAY);
  const [money, platform, checklist, customers, releases, costs, leads, billing] = await Promise.all([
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
    safe(async () => {
      const [members, plans, lastUsage, lastDeploy, deploys30, ai30, incidents, frustrated] = await Promise.all([
        prisma.orgMembership.groupBy({ by: ["organizationId"], _count: { _all: true }, _min: { createdAt: true } }),
        prisma.tenantBillingPlan.findMany({ select: { organizationId: true, tier: true, status: true, cancelAtPeriodEnd: true, trialEndsAt: true }, take: 50_000 }),
        prisma.usageEvent.groupBy({ by: ["organizationId"], _max: { createdAt: true } }),
        prisma.deploymentExecution.groupBy({ by: ["organizationId"], _max: { createdAt: true } }),
        prisma.deploymentExecution.groupBy({ by: ["organizationId", "conclusion"], where: { createdAt: { gte: d30 } }, _count: { _all: true } }),
        prisma.usageEvent.groupBy({ by: ["organizationId"], where: { createdAt: { gte: d30 } }, _count: { _all: true } }),
        prisma.deploymentIncident.groupBy({ by: ["organizationId"], where: { status: "open" }, _count: { _all: true } }),
        prisma.feedbackRecord.groupBy({ by: ["organizationId"], where: { createdAt: { gte: d30 }, sentiment: { in: ["frustrated", "negative"] } }, _count: { _all: true } }),
      ]);
      const plan = new Map(plans.map((p) => [p.organizationId, p]));
      const latest = new Map<string, Date>();
      for (const r of [...lastUsage, ...lastDeploy]) { const at = r._max.createdAt; if (at && (!latest.get(r.organizationId) || at > latest.get(r.organizationId)!)) latest.set(r.organizationId, at); }
      const dep = new Map<string, { total: number; failed: number }>();
      for (const r of deploys30) { const d = dep.get(r.organizationId) ?? { total: 0, failed: 0 }; d.total += r._count._all; if (r.conclusion === "failure") d.failed += r._count._all; dep.set(r.organizationId, d); }
      const count = (rows: Array<{ organizationId: string | null; _count: { _all: number } }>) => new Map(rows.filter((r) => r.organizationId).map((r) => [r.organizationId as string, r._count._all]));
      const ai = count(ai30), inc = count(incidents), neg = count(frustrated);
      const all = members.map((mb) => {
        const p = plan.get(mb.organizationId);
        return workspaceHealth({
          organizationId: mb.organizationId, tier: p?.tier ?? null, planStatus: p?.status ?? null, cancelAtPeriodEnd: p?.cancelAtPeriodEnd ?? false, trialEndsAt: p?.trialEndsAt?.toISOString() ?? null,
          members: mb._count._all, createdAt: (mb._min.createdAt ?? now).toISOString(), lastActiveAt: latest.get(mb.organizationId)?.toISOString() ?? null,
          deployments30: dep.get(mb.organizationId)?.total ?? 0, failedDeployments30: dep.get(mb.organizationId)?.failed ?? 0, aiCalls30: ai.get(mb.organizationId) ?? 0,
          openIncidents: inc.get(mb.organizationId) ?? 0, negativeFeedback30: neg.get(mb.organizationId) ?? 0,
        }, now);
      });
      const bands = { healthy: 0, watch: 0, at_risk: 0, new: 0 };
      for (const h of all) bands[h.band] += 1;
      return { rows: rankHealth(all).slice(0, 25), bands, payingAtRisk: all.filter((h) => h.paying && h.band === "at_risk").length };
    }),
    safe(() => readReleases(now)),
    safe(async () => {
      const [row, ai, addOns, settlements, supporters] = await Promise.all([
        prisma.founderBlueprint.findUnique({ where: { id: "company" }, select: { document: true } }),
        prisma.usageEvent.aggregate({ where: { createdAt: { gte: d30 } }, _sum: { costCents: true } }),
        prisma.addOnPurchase.aggregate({ where: { status: { in: ["paid", "partially_refunded"] }, createdAt: { gte: d30 } }, _sum: { pricePaidCents: true, refundedAmountCents: true } }),
        prisma.aIUsageBillingSettlement.aggregate({ where: { status: "submitted", createdAt: { gte: d30 } }, _sum: { amountCents: true } }),
        prisma.foundingSupporterPurchase.aggregate({ where: { status: "paid", createdAt: { gte: d30 } }, _sum: { amountCents: true, refundedAmountCents: true } }),
      ]);
      const stored = row ? validateBlueprint(row.document) : null;
      const map = stored?.ok ? stored.blueprint : DEFAULT_BLUEPRINT;
      const totals = map.departments.map((d) => departmentCost(map, d.id));
      return {
        mappedToolsCents: Math.round(totals.reduce((t, d) => t + d.monthlyTools, 0) * 100),
        mappedLaborCents: Math.round(totals.reduce((t, d) => t + d.monthlyLabor, 0) * 100),
        mapSaved: Boolean(stored?.ok),
        aiProviderCost30Cents: ai._sum.costCents ?? 0,
        revenue30Cents: (addOns._sum.pricePaidCents ?? 0) - (addOns._sum.refundedAmountCents ?? 0) + (settlements._sum.amountCents ?? 0) + (supporters._sum.amountCents ?? 0) - (supporters._sum.refundedAmountCents ?? 0),
      };
    }),
    safe(async () => {
      const [rows, doc] = await Promise.all([
        prisma.lead.findMany({ where: { createdAt: { gte: d30 } }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, name: true, email: true, source: true, createdAt: true, fullPayload: true } }),
        prisma.founderBlueprint.findUnique({ where: { id: "lead-followups" }, select: { document: true, version: true } }),
      ]);
      const list = followUps(rows.map((r) => ({ id: r.id, name: r.name, email: r.email, source: r.source, createdAt: r.createdAt.toISOString(), ...leadDetails(r.fullPayload), support: leadSupportState(r.fullPayload) })), readFollowUpState(doc?.document), now);
      return { rows: list, version: doc?.version ?? 0, waitingOverDay: list.filter((l) => !l.answered && l.waitingHours >= 24).length };
    }),
    safe(async () => {
      const [overdue, plans, notices] = await Promise.all([
        prisma.creditInvoice.findMany({ where: { status: "open", livemode: true, dueAt: { lt: now } }, orderBy: { dueAt: "asc" }, take: 50, select: { organizationId: true, amountCents: true, dueAt: true, stripeInvoiceId: true, stripeCustomerId: true } }),
        prisma.tenantBillingPlan.findMany({
          where: { OR: [{ status: "past_due" }, { status: "trialing", trialEndsAt: { gte: now, lte: in7 } }, { cancelAtPeriodEnd: true, status: { in: ["active", "trialing", "past_due"] } }] },
          take: 200, select: { organizationId: true, status: true, trialEndsAt: true, currentPeriodEndsAt: true, cancelAtPeriodEnd: true, stripeCustomerId: true },
        }),
        prisma.auditLog.findMany({ where: { action: "billing_notice_sent", createdAt: { gte: new Date(now.getTime() - 40 * DAY) } }, orderBy: { createdAt: "desc" }, take: 2_000, select: { createdAt: true, metadata: true } }),
      ]);
      const sent = noticesByWorkspace(notices.map((n) => ({ createdAt: n.createdAt.toISOString(), metadata: n.metadata })));
      return billingFollowUps([
        ...overdue.map((i) => ({ kind: "overdue_invoice" as const, organizationId: i.organizationId, amountCents: i.amountCents, at: i.dueAt.toISOString(), stripeInvoiceId: i.stripeInvoiceId, stripeCustomerId: i.stripeCustomerId, testMode: false })),
        ...plans.map((p) => p.status === "past_due"
          ? { kind: "failed_payment" as const, organizationId: p.organizationId, at: null, stripeCustomerId: p.stripeCustomerId }
          : p.cancelAtPeriodEnd
            ? { kind: "cancelling" as const, organizationId: p.organizationId, at: p.currentPeriodEndsAt?.toISOString() ?? null, stripeCustomerId: p.stripeCustomerId }
            : { kind: "trial_ending" as const, organizationId: p.organizationId, at: p.trialEndsAt?.toISOString() ?? null, stripeCustomerId: p.stripeCustomerId }),
      ].map((f) => ({ ...f, noticesSent: NOTICE_KIND[f.kind] ? sent.get(`${f.organizationId}:${NOTICE_KIND[f.kind]}`) ?? [] : [] })), now, (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_"));
    }),
  ]);
  const updateRollout = releases ? await safe(async () => {
    const file = await readRolloutFile(now.getTime());
    const states: Record<string, RolloutState> = {};
    for (const r of releases.recent) if (compareVersions(r.version, FIRST_SELF_UPDATING_VERSION) >= 0) states[r.version] = rolloutState(r, file.releases, now);
    return states;
  }) : null;
  return { generatedAt: now.toISOString(), money, platform, checklist, customers, releases, updateRollout, website: liveBuild(), costs, leads, billing };
}
