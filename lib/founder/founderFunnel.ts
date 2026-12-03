/**
 * Reads the facts behind the funnel for every workspace: when it was created, connected a repository,
 * first deployed, was last active and first paid, which sign-up channel its first owner came from, and
 * the activation reminders V19 sent it. Founder only; read-only. Returns null when anything fails, so
 * the page says it could not be read instead of showing partial numbers.
 */
import "server-only";
import { prisma } from "@/lib/db";
import { PUBLIC_PLAN_CATALOG } from "@/lib/billing/publicPlanCatalog";
import { decodeChannel, SIGNUP_SOURCE_AUDIT_ACTION, type SignupChannel } from "@/lib/growth/firstTouch";
import { readSentActivationNudges } from "@/lib/onboarding/activationNudges.server";
import type { WorkspaceFacts } from "./funnelStages";

const DAY = 86_400_000;
const paidTier = (tier: string) => (PUBLIC_PLAN_CATALOG.find((p) => p.id === tier)?.monthlyPricePerUserCents ?? 0) > 0;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const earliest = (...ds: Array<Date | null | undefined>) => ds.filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

export const activationRemindersOn = () => process.env.ACTIVATION_NUDGES !== "off";

export async function readWorkspaceFacts(now = new Date()): Promise<WorkspaceFacts[] | null> {
  try {
    const d365 = new Date(now.getTime() - 365 * DAY);
    const owners = await prisma.orgMembership.findMany({ where: { role: "owner" }, select: { organizationId: true, userId: true, createdAt: true }, take: 50_000 });
    const first = new Map<string, { at: Date; userId: string }>();
    for (const o of owners) { const c = first.get(o.organizationId); if (!c || o.createdAt < c.at) first.set(o.organizationId, { at: o.createdAt, userId: o.userId }); }
    const orgs = [...first.keys()];
    if (orgs.length === 0) return [];
    const ownerIds = [...new Set([...first.values()].map((f) => f.userId))];
    const [repos, deploys, usage, plans, addOns, settlements, sources, nudges] = await Promise.all([
      prisma.repository.groupBy({ by: ["organizationId"], _min: { createdAt: true } }),
      prisma.deploymentExecution.groupBy({ by: ["organizationId"], _min: { createdAt: true }, _max: { createdAt: true } }),
      prisma.usageEvent.groupBy({ by: ["organizationId"], where: { createdAt: { gte: new Date(now.getTime() - 90 * DAY) } }, _max: { createdAt: true } }),
      prisma.tenantBillingPlan.findMany({ where: { status: "active" }, select: { organizationId: true, tier: true, createdAt: true }, take: 20_000 }),
      prisma.addOnPurchase.groupBy({ by: ["organizationId"], where: { status: { in: ["paid", "partially_refunded"] }, createdAt: { gte: d365 } }, _min: { createdAt: true } }),
      prisma.aIUsageBillingSettlement.groupBy({ by: ["organizationId"], where: { status: "submitted", createdAt: { gte: d365 } }, _min: { createdAt: true } }),
      prisma.auditLog.findMany({ where: { action: SIGNUP_SOURCE_AUDIT_ACTION }, select: { createdAt: true, metadata: true }, orderBy: { createdAt: "asc" }, take: 50_000 }),
      readSentActivationNudges(),
    ]);
    const repoAt = new Map(repos.map((r) => [r.organizationId, r._min.createdAt]));
    const deployAt = new Map(deploys.map((d) => [d.organizationId, { first: d._min.createdAt, last: d._max.createdAt }]));
    const usedAt = new Map(usage.map((u) => [u.organizationId, u._max.createdAt]));
    const planAt = new Map<string, Date>();
    for (const p of plans) if (paidTier(p.tier)) { const c = planAt.get(p.organizationId); if (!c || p.createdAt < c) planAt.set(p.organizationId, p.createdAt); }
    const addOnAt = new Map(addOns.map((a) => [a.organizationId, a._min.createdAt]));
    const settledAt = new Map(settlements.map((s) => [s.organizationId, s._min.createdAt]));
    // First recorded sign-up channel per person (rows come oldest first).
    const wanted = new Set(ownerIds);
    const channelOf = new Map<string, SignupChannel>();
    for (const s of sources) {
      const m = (s.metadata ?? {}) as Record<string, unknown>;
      const ch = decodeChannel(m.channel);
      if (typeof m.userId === "string" && ch && wanted.has(m.userId) && !channelOf.has(m.userId)) channelOf.set(m.userId, ch);
    }
    const nudgesBy = new Map<string, WorkspaceFacts["nudges"]>();
    for (const n of nudges) { const l = nudgesBy.get(n.organizationId) ?? []; l.push({ kind: n.kind, at: n.at.toISOString() }); nudgesBy.set(n.organizationId, l); }
    return orgs.map((org) => {
      const f = first.get(org)!;
      const dep = deployAt.get(org);
      const lastActive = [dep?.last, usedAt.get(org)].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      const firstPaid = earliest(planAt.get(org), addOnAt.get(org), settledAt.get(org));
      return {
        organizationId: org, createdAt: f.at.toISOString(), firstRepoAt: iso(repoAt.get(org)), firstDeployAt: iso(dep?.first),
        lastActiveAt: iso(lastActive), paying: firstPaid !== null, firstPaidAt: iso(firstPaid),
        channel: channelOf.get(f.userId) ?? null, nudges: nudgesBy.get(org) ?? [],
      };
    });
  } catch {
    return null;
  }
}
