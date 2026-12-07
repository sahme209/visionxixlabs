/**
 * V19 change tickets: HTTP handlers shared by the cockpit (/api/control/...) and the desktop app
 * (/api/desktop/...). Any member raises a ticket and asks for free slots; the environment's approvers
 * (its approver group, or owners and admins) decide; the requester or an admin withdraws. Each ticket
 * books a slot on the deploy calendar (lib/deployCalendar) so there is one calendar; the slot is
 * cancelled when the ticket is withdrawn or rejected. Everything is audited.
 */
import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  assessRisk, canCancel, closureJson, decideTicket, parseApprovals, parseClosure, ticketKey, ticketProgress, validateTicketInput,
  type Closure, type Progress, type TicketDeployFact, type ValidTicketInput,
} from "./ticketKernel";
import { bookingFacts, environmentSpans, findSlots, OPEN_STATES } from "./calendarKernel";

export interface TicketCaller { organizationId: string; userId: string; isAdmin: boolean }
export interface TicketHttpOut { status: number; body: Record<string, unknown> }

const DAY = 86_400_000;
const fail = (status: number, error: string): TicketHttpOut => ({ status, body: { ok: false, error } });
const done = (data: Record<string, unknown> = {}): TicketHttpOut => ({ status: 200, body: { ok: true, data } });

function isMissingTable(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "P2021" || code === "P2022" || /does not exist/i.test(String((err as Error | null)?.message ?? ""));
}
const unavailable = (err: unknown) => (isMissingTable(err) ? fail(503, "migration_pending") : fail(503, "change_tickets_unavailable"));

const audit = (c: { organizationId: string; userId: string }, kind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: c.organizationId, kind, subjectKind: "change_ticket", subjectId, summary, actorUserId: c.userId }).catch(() => undefined);

async function memberNames(organizationId: string): Promise<Map<string, string>> {
  const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true }, take: 500 });
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true, email: true } });
  return new Map(users.map((u) => [u.id, u.name || u.email.split("@")[0]]));
}

/** May this person decide tickets for the environment? Its approver group when set, otherwise owners and admins. */
async function approverCheck(c: TicketCaller, environmentIds: string[]): Promise<Map<string, boolean>> {
  const envs = await prisma.environment.findMany({ where: { organizationId: c.organizationId, id: { in: environmentIds } }, select: { id: true, approverGroupId: true } });
  const groupIds = [...new Set(envs.map((e) => e.approverGroupId).filter((v): v is string => !!v))];
  const groups = groupIds.length ? await prisma.approverGroup.findMany({ where: { organizationId: c.organizationId, id: { in: groupIds } }, select: { id: true, memberUserIds: true } }) : [];
  const byId = new Map(groups.map((g) => [g.id, g.memberUserIds]));
  return new Map(envs.map((e) => [e.id, e.approverGroupId ? (byId.get(e.approverGroupId) ?? []).includes(c.userId) : c.isAdmin]));
}

type TicketRow = Awaited<ReturnType<typeof prisma.v19ChangeTicket.findMany>>[number];

async function deployFacts(organizationId: string, tickets: Array<Pick<TicketRow, "number" | "environmentId">>): Promise<Map<number, TicketDeployFact[]>> {
  const out = new Map<number, TicketDeployFact[]>();
  if (!tickets.length) return out;
  const keys = tickets.map((t) => ticketKey(t.number));
  const runs = await prisma.deploymentExecution.findMany({
    where: { organizationId, OR: keys.map((k) => ({ changeTicket: { equals: k, mode: "insensitive" as const } })) },
    select: { id: true, environmentId: true, changeTicket: true, status: true, conclusion: true, createdAt: true, completedAt: true },
    orderBy: { createdAt: "desc" }, take: 500,
  });
  const incidents = runs.length ? await prisma.deploymentIncident.findMany({ where: { organizationId, releaseId: { in: runs.map((r) => r.id) } }, select: { id: true, releaseId: true, severity: true, reportedAt: true } }) : [];
  for (const t of tickets) {
    const key = ticketKey(t.number);
    out.set(t.number, runs.filter((r) => r.environmentId === t.environmentId && r.changeTicket?.toUpperCase() === key).map((r) => ({
      id: r.id, status: r.status, conclusion: r.conclusion, createdAt: r.createdAt, finishedAt: r.completedAt,
      incidents: incidents.filter((i) => i.releaseId === r.id).map((i) => ({ id: i.id, severity: i.severity, reportedAt: i.reportedAt })),
    })));
  }
  return out;
}

function progressJson(p: Progress) {
  switch (p.phase) {
    case "deploying": return { phase: p.phase, deploymentId: p.deploymentId };
    case "in_review": return { phase: p.phase, deploymentId: p.deploymentId, reviewEndsAt: p.reviewEndsAt.toISOString() };
    case "closed": return { phase: p.phase, closure: closureJson(p.closure) };
    default: return { phase: p.phase };
  }
}

/** Tickets with a window in the last 60 days or later, newest window first. */
export async function readTickets(c: TicketCaller): Promise<TicketHttpOut> {
  try {
    const now = new Date();
    const [rows, environments, names] = await Promise.all([
      prisma.v19ChangeTicket.findMany({ where: { organizationId: c.organizationId, windowEnd: { gt: new Date(now.getTime() - 60 * DAY) } }, orderBy: { windowStart: "desc" }, take: 200 }),
      prisma.environment.findMany({ where: { organizationId: c.organizationId }, select: { id: true, name: true, slug: true, tier: true, changeTicketRule: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }] }),
      memberNames(c.organizationId),
    ]);
    const [facts, approver] = await Promise.all([deployFacts(c.organizationId, rows), approverCheck(c, environments.map((e) => e.id))]);
    const envName = new Map(environments.map((e) => [e.id, e.name]));
    const tickets = rows.map((t) => {
      const approvals = parseApprovals(t.approvals);
      const progress = ticketProgress(t, facts.get(t.number) ?? [], now, parseClosure(t.closure));
      const canDecide = t.state === "awaiting_approval" && t.requestedBy !== c.userId && !approvals.some((a) => a.userId === c.userId) && (approver.get(t.environmentId) ?? false) && t.windowEnd > now;
      return {
        id: t.id, key: ticketKey(t.number), title: t.title, summary: t.summary, state: t.state, risk: t.risk, riskReasons: Array.isArray(t.riskReasons) ? t.riskReasons : [],
        environmentId: t.environmentId, environmentName: envName.get(t.environmentId) ?? t.environmentSlug, environmentSlug: t.environmentSlug,
        windowStart: t.windowStart.toISOString(), windowEnd: t.windowEnd.toISOString(), repositoryFullName: t.repositoryFullName, commitSha: t.commitSha,
        rollbackPlan: t.rollbackPlan, testPlan: t.testPlan, requiredApprovals: t.requiredApprovals,
        requestedBy: { id: t.requestedBy, name: names.get(t.requestedBy) ?? "Former member" },
        approvals: approvals.map((a) => ({ ...a, name: names.get(a.userId) ?? "Former member" })),
        decidedBy: t.decidedBy ? names.get(t.decidedBy) ?? "Former member" : null, decisionNote: t.decisionNote,
        progress: progressJson(progress), createdAt: t.createdAt.toISOString(),
        canDecide, canCancel: canCancel(t, c) && progress.phase !== "closed",
      };
    });
    return done({
      now: now.toISOString(), me: c.userId,
      environments: environments.map((e) => ({ id: e.id, name: e.name, slug: e.slug, production: e.tier === "prod", requiresV19Ticket: (e.changeTicketRule as { provider?: string } | null)?.provider === "v19" })),
      tickets, needsYou: tickets.filter((t) => t.canDecide).length,
    });
  } catch (err) {
    return unavailable(err);
  }
}

/** What is already booked on an environment: open V19 tickets and other deploy-calendar slots. */
async function openBookings(organizationId: string, environmentId: string, excludeId?: string): Promise<Array<{ start: number; end: number; key: string }>> {
  const now = new Date();
  const tickets = await prisma.v19ChangeTicket.findMany({
    where: { organizationId, environmentId, state: { in: [...OPEN_STATES] }, windowEnd: { gt: now }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, number: true, windowStart: true, windowEnd: true, deploySlotId: true }, take: 200,
  });
  const ticketSlots = new Set(tickets.flatMap((t) => (t.deploySlotId ? [t.deploySlotId] : [])));
  const slots = await prisma.deploySlot.findMany({
    where: { organizationId, environmentId, status: "booked", endsAt: { gt: now } },
    select: { id: true, title: true, startsAt: true, endsAt: true }, take: 200,
  }).catch(() => []);
  return [
    ...tickets.map((t) => ({ start: t.windowStart.getTime(), end: t.windowEnd.getTime(), key: ticketKey(t.number) })),
    ...slots.filter((sl) => !ticketSlots.has(sl.id)).map((sl) => ({ start: sl.startsAt.getTime(), end: sl.endsAt.getTime(), key: `"${sl.title}"` })),
  ];
}

/** Books the ticket's window on the deploy calendar. Best effort: a ticket never fails because of it. */
async function bookCalendarSlot(c: TicketCaller, t: { id: string; key: string; title: string; environmentId: string; windowStart: Date; windowEnd: Date; repositoryFullName: string | null; commitSha: string | null }) {
  try {
    const label = (await memberNames(c.organizationId)).get(c.userId) ?? "A workspace member";
    const slot = await prisma.deploySlot.create({
      data: {
        organizationId: c.organizationId, environmentId: t.environmentId, title: `${t.key} ${t.title}`.slice(0, 120),
        repositoryFullName: t.repositoryFullName, ref: t.commitSha, note: `V19 change ticket ${t.key}. Open it in Tickets → Change requests.`,
        startsAt: t.windowStart, endsAt: t.windowEnd, bookedByUserId: c.userId, bookedByLabel: label,
      },
      select: { id: true },
    });
    await prisma.v19ChangeTicket.update({ where: { id: t.id }, data: { deploySlotId: slot.id } });
  } catch { /* best-effort: the deploy calendar may not be migrated yet */ }
}

/** Cancels the ticket's deploy-calendar slot when the ticket is withdrawn or rejected. */
async function cancelCalendarSlot(c: TicketCaller, slotId: string | null) {
  if (!slotId) return;
  try {
    const label = (await memberNames(c.organizationId)).get(c.userId) ?? "A workspace member";
    await prisma.deploySlot.updateMany({ where: { id: slotId, organizationId: c.organizationId, status: "booked" }, data: { status: "cancelled", cancelledAt: new Date(), cancelledByUserId: c.userId, cancelledByLabel: label } });
  } catch { /* best-effort */ }
}

async function recentHistory(organizationId: string, environmentId: string, days: number) {
  return prisma.deploymentExecution.findMany({
    where: { organizationId, environmentId, status: "completed", createdAt: { gt: new Date(Date.now() - days * DAY) } },
    select: { createdAt: true, conclusion: true }, take: 2000,
  });
}

/** Risk for a ticket as typed: the same facts and rules whether it is previewed or raised. */
async function scoreTicket(c: TicketCaller, input: ValidTicketInput) {
  const env = await prisma.environment.findFirst({ where: { id: input.environmentId, organizationId: c.organizationId }, select: { id: true, name: true, slug: true, tier: true, changeWindowRuleJson: true } });
  if (!env) return null;
  const s = { start: input.windowStart.getTime(), end: input.windowEnd.getTime() };
  const [booked, history] = await Promise.all([openBookings(c.organizationId, env.id), recentHistory(c.organizationId, env.id, 30)]);
  const spans = environmentSpans(env.changeWindowRuleJson, s.start - DAY, Math.ceil((s.end - s.start) / DAY) + 2);
  const facts = bookingFacts(s, spans, booked);
  const risk = assessRisk({
    production: env.tier === "prod", freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.length,
    recentDeploys: history.length, recentFailures: history.filter((h) => h.conclusion !== "success").length,
    hasRollbackPlan: !!input.rollbackPlan, hasCommit: !!input.commitSha,
  });
  return { env, facts, risk };
}

/**
 * What the ticket would be rated if raised now, while the person is still typing. Saves nothing and
 * writes no audit entry. Input that isn't complete yet comes back as { incomplete: <reason> } so the
 * form can say what is missing without an error.
 */
export async function previewTicket(c: TicketCaller, body: Record<string, unknown> | null): Promise<TicketHttpOut> {
  const v = validateTicketInput({ ...body, title: "preview" }, new Date());
  if (!v.ok) return done({ incomplete: v.error });
  try {
    const scored = await scoreTicket(c, v.value);
    if (!scored) return fail(404, "environment_not_found");
    const { facts, risk } = scored;
    return done({ risk: risk.risk, riskReasons: risk.reasons, requiredApprovals: risk.requiredApprovals, conflicts: { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.map((o) => o.key) } });
  } catch (err) {
    return unavailable(err);
  }
}

export async function createTicket(c: TicketCaller, body: Record<string, unknown> | null): Promise<TicketHttpOut> {
  const now = new Date();
  const v = validateTicketInput(body, now);
  if (!v.ok) return fail(400, v.error);
  const input = v.value;
  const releaseRequestId = typeof body?.releaseRequestId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.releaseRequestId) ? body.releaseRequestId : null;
  try {
    const scored = await scoreTicket(c, input);
    if (!scored) return fail(404, "environment_not_found");
    const { env, facts, risk } = scored;
    let created: { id: string; number: number } | null = null;
    for (let attempt = 0; attempt < 4 && !created; attempt++) {
      try {
        created = await prisma.$transaction(async (tx) => {
          const last = await tx.v19ChangeTicket.findFirst({ where: { organizationId: c.organizationId }, orderBy: { number: "desc" }, select: { number: true } });
          return tx.v19ChangeTicket.create({
            data: {
              organizationId: c.organizationId, number: (last?.number ?? 0) + 1, title: input.title, summary: input.summary, environmentId: env.id, environmentSlug: env.slug,
              windowStart: input.windowStart, windowEnd: input.windowEnd, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha,
              rollbackPlan: input.rollbackPlan, testPlan: input.testPlan, risk: risk.risk, riskReasons: risk.reasons, requiredApprovals: risk.requiredApprovals,
              requestedBy: c.userId, releaseRequestId,
            },
            select: { id: true, number: true },
          });
        });
      } catch (err) {
        if ((err as { code?: string } | null)?.code !== "P2002") throw err;
      }
    }
    if (!created) return fail(409, "ticket_changed");
    const key = ticketKey(created.number);
    await bookCalendarSlot(c, { id: created.id, key, title: input.title, environmentId: env.id, windowStart: input.windowStart, windowEnd: input.windowEnd, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha });
    await audit(c, "change_ticket.raised", created.id, `Raised ${key} "${input.title}" for ${env.name} (${risk.risk} risk, ${risk.requiredApprovals} approval${risk.requiredApprovals === 1 ? "" : "s"} needed)`);
    return done({ id: created.id, key, risk: risk.risk, riskReasons: risk.reasons, requiredApprovals: risk.requiredApprovals, conflicts: { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.map((o) => o.key) } });
  } catch (err) {
    return unavailable(err);
  }
}

export async function decide(c: TicketCaller, body: Record<string, unknown> | null): Promise<TicketHttpOut> {
  const id = typeof body?.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.id) ? body.id : null;
  const action = body?.action;
  if (!id || (action !== "approve" && action !== "reject" && action !== "cancel")) return fail(400, "invalid_payload");
  const note = typeof body?.note === "string" ? body.note : null;
  try {
    const now = new Date();
    const t = await prisma.v19ChangeTicket.findFirst({ where: { id, organizationId: c.organizationId } });
    if (!t) return fail(404, "ticket_not_found");
    const key = ticketKey(t.number);
    if (action === "cancel") {
      if (!canCancel(t, c) || t.closedAt) return fail(403, "cannot_cancel");
      const r = await prisma.v19ChangeTicket.updateMany({ where: { id, organizationId: c.organizationId, updatedAt: t.updatedAt }, data: { state: "cancelled", decidedBy: c.userId, decisionNote: note?.trim().slice(0, 1000) || null } });
      if (r.count !== 1) return fail(409, "ticket_changed");
      await cancelCalendarSlot(c, t.deploySlotId);
      await audit(c, "change_ticket.cancelled", t.id, `Withdrew ${key} "${t.title}"`);
      return done({ state: "cancelled" });
    }
    const approver = (await approverCheck(c, [t.environmentId])).get(t.environmentId) ?? false;
    const result = decideTicket({ ...t, approvals: parseApprovals(t.approvals) }, { kind: action, note }, { userId: c.userId, canApprove: approver }, now);
    if (!result.ok) return fail(result.error === "not_an_approver" || result.error === "own_ticket" ? 403 : 409, result.error);
    const r = await prisma.v19ChangeTicket.updateMany({
      where: { id, organizationId: c.organizationId, updatedAt: t.updatedAt, state: "awaiting_approval" },
      data: { state: result.state, approvals: result.approvals as unknown as object[], ...(result.state !== "awaiting_approval" ? { decidedBy: c.userId, decisionNote: note?.trim() || null } : {}) },
    });
    if (r.count !== 1) return fail(409, "ticket_changed");
    if (result.state === "rejected") await cancelCalendarSlot(c, t.deploySlotId);
    const summary = action === "reject" ? `Rejected ${key} "${t.title}"` : result.state === "approved" ? `Approved ${key} "${t.title}"; it is ready to deploy in its window` : `Approved ${key} "${t.title}" (${result.approvals.length} of ${t.requiredApprovals})`;
    await audit(c, action === "reject" ? "change_ticket.rejected" : "change_ticket.approved", t.id, summary);
    return done({ state: result.state, approvals: result.approvals.length });
  } catch (err) {
    return unavailable(err);
  }
}

export async function suggestSlots(c: TicketCaller, q: { environmentId?: string | null; minutes?: string | null; days?: string | null }): Promise<TicketHttpOut> {
  if (!q.environmentId || !/^[A-Za-z0-9_-]{1,64}$/.test(q.environmentId)) return fail(400, "environment_required");
  try {
    const env = await prisma.environment.findFirst({ where: { id: q.environmentId, organizationId: c.organizationId }, select: { id: true, name: true, changeWindowRuleJson: true } });
    if (!env) return fail(404, "environment_not_found");
    const [booked, history] = await Promise.all([openBookings(c.organizationId, env.id), recentHistory(c.organizationId, env.id, 90)]);
    const result = findSlots({
      changeWindowRule: env.changeWindowRuleJson, minutes: Number(q.minutes) || 60, from: new Date(), days: Number(q.days) || 14,
      booked: booked.map((b) => ({ start: b.start, end: b.end })),
      history: history.map((h) => ({ at: h.createdAt, failed: h.conclusion !== "success" })),
    });
    return done({ environment: { id: env.id, name: env.name }, ...result, historyDeploys: history.length });
  } catch (err) {
    return unavailable(err);
  }
}

/* ---------- Hourly sweep: record closures ---------- */

/** Closes tickets whose outcome is known, so evidence and the gate see a stable record. */
export async function sweepTickets(now: Date): Promise<{ closed: number }> {
  const open = await prisma.v19ChangeTicket.findMany({
    where: { closedAt: null, state: { in: ["awaiting_approval", "approved"] }, windowStart: { lt: now } },
    orderBy: { windowStart: "asc" }, take: 300,
  });
  const byOrg = new Map<string, typeof open>();
  for (const t of open) byOrg.set(t.organizationId, [...(byOrg.get(t.organizationId) ?? []), t]);
  let closed = 0;
  for (const [organizationId, tickets] of byOrg) {
    const facts = await deployFacts(organizationId, tickets);
    for (const t of tickets) {
      const p = ticketProgress(t, facts.get(t.number) ?? [], now, null);
      if (p.phase !== "closed") continue;
      const closure: Closure = p.closure;
      const r = await prisma.v19ChangeTicket.updateMany({ where: { id: t.id, closedAt: null, updatedAt: t.updatedAt }, data: { state: "closed", closure: closureJson(closure), closedAt: closure.closedAt } });
      if (r.count !== 1) continue;
      closed += 1;
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "change_ticket.closed", subjectKind: "change_ticket", subjectId: t.id, summary: `Closed ${ticketKey(t.number)} "${t.title}": ${closure.outcome.replaceAll("_", " ")}. ${closure.summary}`, actorUserId: "system" }).catch(() => undefined);
    }
  }
  return { closed };
}
