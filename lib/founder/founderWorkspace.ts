/**
 * Reads one workspace, or finds workspaces, for the founder console. Read-only. Reads that fail
 * return "unavailable" so the page says so instead of guessing.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { isWorkspaceId, workspaceProfile, type LookupQuery, type WorkspaceProfile } from "./workspaceLookup";
import { readFollowUpState } from "./leadFollowUps";
import { readConversation, SUPPORT_SOURCES } from "./supportOverview";

const DAY = 86_400_000;

export type ProfileResult = { kind: "found"; profile: WorkspaceProfile } | { kind: "not_found" } | { kind: "unavailable" };

export async function readWorkspaceProfile(organizationId: string, now = new Date()): Promise<ProfileResult> {
  if (!isWorkspaceId(organizationId)) return { kind: "not_found" };
  try {
    const d30 = new Date(now.getTime() - 30 * DAY);
    const where = { organizationId };
    const [plan, memberships, invoices, deployments, deploys30, lastDeploy, lastUsage, ai30, incidents, negative, automatic] = await Promise.all([
      prisma.tenantBillingPlan.findUnique({ where, select: { tier: true, status: true, trialEndsAt: true, currentPeriodEndsAt: true, cancelAtPeriodEnd: true, stripeCustomerId: true } }),
      prisma.orgMembership.findMany({ where, select: { userId: true, role: true, createdAt: true, acceptedAt: true }, orderBy: { createdAt: "asc" }, take: 200 }),
      prisma.creditInvoice.findMany({ where, select: { amountCents: true, status: true, dueAt: true, paidAt: true, stripeInvoiceId: true, livemode: true }, orderBy: { dueAt: "desc" }, take: 12 }),
      prisma.deploymentExecution.findMany({ where, select: { repositoryFullName: true, conclusion: true, status: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.deploymentExecution.groupBy({ by: ["conclusion"], where: { organizationId, createdAt: { gte: d30 } }, _count: { _all: true } }),
      prisma.deploymentExecution.findFirst({ where, select: { createdAt: true }, orderBy: { createdAt: "desc" } }),
      prisma.usageEvent.findFirst({ where, select: { createdAt: true }, orderBy: { createdAt: "desc" } }),
      prisma.usageEvent.count({ where: { organizationId, createdAt: { gte: d30 } } }),
      prisma.deploymentIncident.findMany({ where: { organizationId, status: "open" }, select: { title: true, severity: true, reportedAt: true }, orderBy: { reportedAt: "desc" }, take: 10 }),
      prisma.feedbackRecord.count({ where: { organizationId, createdAt: { gte: d30 }, sentiment: { in: ["frustrated", "negative"] } } }),
      prisma.auditLog.findMany({ where: { actor: "system", createdAt: { gte: d30 }, metadata: { path: ["organizationId"], equals: organizationId } }, select: { action: true, createdAt: true, metadata: true }, orderBy: { createdAt: "desc" }, take: 50 }),
    ]);
    if (!plan && memberships.length === 0) return { kind: "not_found" };
    const users = await prisma.user.findMany({ where: { id: { in: memberships.map((m) => m.userId) } }, select: { id: true, email: true, name: true } });
    const emails = users.map((u) => u.email.toLowerCase());
    const [addOns, settlements, leads, followUps] = await Promise.all([
      prisma.addOnPurchase.findMany({ where: { organizationId, status: { in: ["paid", "partially_refunded", "refunded"] } }, select: { pricePaidCents: true, refundedAmountCents: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 200 }),
      prisma.aIUsageBillingSettlement.findMany({ where: { organizationId, status: "submitted" }, select: { amountCents: true, submittedAt: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 200 }),
      emails.length ? prisma.lead.findMany({ where: { source: { in: Object.keys(SUPPORT_SOURCES) }, email: { in: emails, mode: "insensitive" }, updatedAt: { gte: new Date(now.getTime() - 90 * DAY) } }, select: { id: true, name: true, email: true, source: true, createdAt: true, updatedAt: true, fullPayload: true }, orderBy: { updatedAt: "desc" }, take: 20 }) : [],
      prisma.founderBlueprint.findUnique({ where: { id: "lead-followups" }, select: { document: true } }),
    ]);
    const answered = readFollowUpState(followUps?.document).answered;
    const user = new Map(users.map((u) => [u.id, u]));
    const lastActive = [lastDeploy?.createdAt, lastUsage?.createdAt].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0];
    const profile = workspaceProfile({
      organizationId,
      plan: plan ? { ...plan, trialEndsAt: plan.trialEndsAt?.toISOString() ?? null, currentPeriodEndsAt: plan.currentPeriodEndsAt?.toISOString() ?? null } : null,
      members: memberships.map((m) => ({ email: user.get(m.userId)?.email ?? "(account removed)", name: user.get(m.userId)?.name ?? null, role: m.role, joinedAt: m.createdAt.toISOString(), accepted: m.acceptedAt !== null })),
      invoices: invoices.map((i) => ({ ...i, dueAt: i.dueAt.toISOString(), paidAt: i.paidAt?.toISOString() ?? null })),
      deployments: deployments.map((d) => ({ repository: d.repositoryFullName, conclusion: d.conclusion, status: d.status, at: d.createdAt.toISOString() })),
      deployments30: deploys30.reduce((n, r) => n + r._count._all, 0),
      failedDeployments30: deploys30.filter((r) => r.conclusion === "failure").reduce((n, r) => n + r._count._all, 0),
      aiCalls30: ai30,
      lastActiveAt: lastActive?.toISOString() ?? null,
      openIncidents: incidents.map((i) => ({ title: i.title, severity: i.severity, at: i.reportedAt.toISOString() })),
      negativeFeedback30: negative,
      automatic: automatic.map((a) => ({ action: a.action, createdAt: a.createdAt.toISOString(), metadata: a.metadata })),
      testMode: (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_"),
      payments: [
        ...addOns.map((a) => ({ source: "credits" as const, at: a.createdAt.toISOString(), cents: a.pricePaidCents, refundedCents: a.refundedAmountCents })),
        ...settlements.map((x) => ({ source: "usage" as const, at: (x.submittedAt ?? x.createdAt).toISOString(), cents: x.amountCents, refundedCents: 0 })),
      ],
      support: leads.flatMap((l) => readConversation({ ...l, createdAt: l.createdAt.toISOString(), updatedAt: l.updatedAt.toISOString() }, answered) ?? []),
    }, now);
    return { kind: "found", profile };
  } catch {
    return { kind: "unavailable" };
  }
}

export interface LookupMatch { organizationId: string; members: number; tier: string | null; matchedEmail: string | null }

/** Workspaces whose id contains the text, or that a member with that email belongs to. Null when the read fails. */
export async function findWorkspaces(q: LookupQuery): Promise<LookupMatch[] | null> {
  try {
    let rows: Array<{ organizationId: string; matchedEmail: string | null }>;
    if (q.kind === "email") {
      const users = await prisma.user.findMany({ where: { email: { contains: q.value, mode: "insensitive" } }, select: { id: true, email: true }, take: 20 });
      const email = new Map(users.map((u) => [u.id, u.email]));
      const ms = await prisma.orgMembership.findMany({ where: { userId: { in: users.map((u) => u.id) } }, select: { organizationId: true, userId: true }, take: 50 });
      rows = ms.map((m) => ({ organizationId: m.organizationId, matchedEmail: email.get(m.userId) ?? null }));
    } else {
      const [ms, plans] = await Promise.all([
        prisma.orgMembership.findMany({ where: { organizationId: { contains: q.value } }, select: { organizationId: true }, distinct: ["organizationId"], take: 20 }),
        prisma.tenantBillingPlan.findMany({ where: { organizationId: { contains: q.value } }, select: { organizationId: true }, take: 20 }),
      ]);
      rows = [...ms, ...plans].map((r) => ({ organizationId: r.organizationId, matchedEmail: null }));
    }
    const unique = [...new Map(rows.map((r) => [r.organizationId, r])).values()].slice(0, 20);
    const ids = unique.map((r) => r.organizationId);
    const [counts, plans] = await Promise.all([
      prisma.orgMembership.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids } }, _count: { _all: true } }),
      prisma.tenantBillingPlan.findMany({ where: { organizationId: { in: ids } }, select: { organizationId: true, tier: true } }),
    ]);
    const count = new Map(counts.map((c) => [c.organizationId, c._count._all]));
    const tier = new Map(plans.map((p) => [p.organizationId, p.tier]));
    return unique.map((r) => ({ organizationId: r.organizationId, members: count.get(r.organizationId) ?? 0, tier: tier.get(r.organizationId) ?? null, matchedEmail: r.matchedEmail }));
  } catch {
    return null;
  }
}
