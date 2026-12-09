/**
 * Reads what lib/iam/leftBehind.ts sorts: every place a person can still be named after they leave.
 * Each source is read on its own; one that fails is null (said as "couldn't read", never as clear).
 * The whole reader never throws: members unreadable → null, and the page shows nothing.
 */
import { prisma } from "@/lib/db";
import type { LbFacts } from "@/lib/iam/leftBehind";

const settle = <T,>(p: () => Promise<T>): Promise<T | null> => Promise.resolve().then(p).catch(() => null);

function userTargets(stepsJson: unknown): string[] {
  if (!Array.isArray(stepsJson)) return [];
  return stepsJson.flatMap((s) => {
    const t = (s as { target?: { kind?: unknown; id?: unknown } } | null)?.target;
    return t && t.kind === "user" && typeof t.id === "string" ? [t.id] : [];
  });
}

export async function readLeftBehindFacts(orgId: string, now = new Date()): Promise<LbFacts | null> {
  try {
    const memberships = await prisma.orgMembership.findMany({ where: { organizationId: orgId, acceptedAt: { not: null } }, select: { userId: true }, take: 5000 });
    const memberUserIds = memberships.map((m) => m.userId);
    const [schedules, overrides, policies, watch, tickets, handoffs, goals, routines, slots, apiKeys] = await Promise.all([
      settle(() => prisma.onCallSchedule.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, participantUserIds: true }, take: 500 })),
      settle(() => prisma.onCallOverride.findMany({ where: { organizationId: orgId, endsAt: { gt: now } }, select: { scheduleId: true, userId: true, startsAt: true, endsAt: true }, take: 2000 })),
      settle(() => prisma.onCallEscalationPolicy.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, stepsJson: true }, take: 500 })),
      settle(() => prisma.watchService.findMany({ where: { organizationId: orgId, rollbackMode: "rollback" }, select: { id: true, name: true, rollbackUserId: true }, take: 1000 })),
      settle(() => prisma.v19ChangeTicket.findMany({ where: { organizationId: orgId, state: { in: ["awaiting_approval", "approved"] } }, select: { number: true, title: true, state: true, requestedBy: true }, take: 2000 })),
      settle(() => prisma.approvalHandoff.findMany({ where: { organizationId: orgId, status: "active", expiresAt: { gt: now } }, select: { id: true, grantedBy: true, scope: true, environmentId: true }, take: 1000 })),
      settle(() => prisma.agentGoal.findMany({ where: { organizationId: orgId, status: { in: ["active", "waiting_person"] } }, select: { id: true, title: true, createdByUserId: true }, take: 1000 })),
      settle(() => prisma.agentRoutine.findMany({ where: { organizationId: orgId, enabled: true }, select: { id: true, name: true, createdByUserId: true }, take: 2000 })),
      settle(() => prisma.deploySlot.findMany({ where: { organizationId: orgId, status: "booked", endsAt: { gt: now } }, select: { id: true, title: true, startsAt: true, bookedByUserId: true }, take: 2000 })),
      settle(() => prisma.apiKey.findMany({ where: { organizationId: orgId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { id: true, name: true, createdBy: true }, take: 2000 })),
    ]);
    // Slots a change ticket booked belong to that ticket; environment names for hand-offs.
    const slotIds = (slots ?? []).map((s) => s.id);
    const [ticketSlots, environments] = await Promise.all([
      slotIds.length ? settle(() => prisma.v19ChangeTicket.findMany({ where: { organizationId: orgId, deploySlotId: { in: slotIds } }, select: { deploySlotId: true } })) : Promise.resolve([] as { deploySlotId: string | null }[]),
      handoffs?.length ? settle(() => prisma.environment.findMany({ where: { organizationId: orgId, id: { in: [...new Set(handoffs.map((h) => h.environmentId))] } }, select: { id: true, name: true } })) : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const policyFacts = policies?.map((p) => ({ id: p.id, name: p.name, userTargets: userTargets(p.stepsJson) })) ?? null;
    // Everyone named anywhere, so people read a name or email rather than an id.
    const named = new Set<string>(memberUserIds);
    for (const s of schedules ?? []) s.participantUserIds.forEach((u) => named.add(u));
    for (const o of overrides ?? []) named.add(o.userId);
    for (const p of policyFacts ?? []) p.userTargets.forEach((u) => named.add(u));
    for (const w of watch ?? []) if (w.rollbackUserId) named.add(w.rollbackUserId);
    for (const t of tickets ?? []) named.add(t.requestedBy);
    for (const h of handoffs ?? []) named.add(h.grantedBy);
    for (const g of goals ?? []) named.add(g.createdByUserId);
    for (const r of routines ?? []) named.add(r.createdByUserId);
    for (const s of slots ?? []) if (s.bookedByUserId) named.add(s.bookedByUserId);
    const keyEmails = [...new Set((apiKeys ?? []).map((k) => k.createdBy).filter((e) => e && e.includes("@")))];
    const users = await settle(() => prisma.user.findMany({
      where: { OR: [{ id: { in: [...named] } }, ...(keyEmails.length ? [{ email: { in: keyEmails, mode: "insensitive" as const } }] : [])] },
      select: { id: true, email: true, name: true }, take: 10000,
    }));
    // Without names the list would show ids; and without member emails every key would look orphaned.
    if (!users) return null;
    const memberSet = new Set(memberUserIds);
    const people = Object.fromEntries(users.map((u) => [u.id, u.email]));
    const forTicket = new Set((ticketSlots ?? []).map((t) => t.deploySlotId).filter(Boolean));
    const envName = new Map((environments ?? []).map((e) => [e.id, e.name]));
    return {
      memberUserIds,
      memberEmails: users.filter((u) => memberSet.has(u.id)).map((u) => u.email),
      people,
      schedules: schedules && overrides && policyFacts ? schedules : null,
      overrides: schedules && overrides && policyFacts ? overrides.map((o) => ({ scheduleId: o.scheduleId, userId: o.userId, startsAt: o.startsAt.toISOString(), endsAt: o.endsAt.toISOString() })) : null,
      policies: schedules && overrides ? policyFacts : null,
      watch,
      tickets,
      handoffs: handoffs?.map((h) => ({ id: h.id, grantedBy: h.grantedBy, scope: h.scope, environment: envName.get(h.environmentId) ?? "an environment" })) ?? null,
      goals,
      routines,
      // A slot whose ticket link couldn't be read is never offered for cancelling.
      slots: slots ? slots.map((s) => ({ id: s.id, title: s.title, startsAt: s.startsAt.toISOString(), bookedByUserId: s.bookedByUserId, forTicket: ticketSlots === null || forTicket.has(s.id) })) : null,
      apiKeys,
    };
  } catch {
    return null;
  }
}
