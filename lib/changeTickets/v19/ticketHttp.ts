/**
 * V19 change tickets and the change calendar: HTTP handlers shared by the cockpit (/api/control/...)
 * and the desktop app (/api/desktop/...). Any member raises a ticket and reads the calendar; the
 * environment's approvers (its approver group, or owners and admins) decide; the requester or an admin
 * withdraws; owners and admins create or revoke the calendar subscription link. Everything is audited.
 */
import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { decidingRecord } from "@/lib/releaseops/changeTickets";
import {
  assessRisk, canCancel, closureJson, decideTicket, parseApprovals, parseClosure, ticketKey, ticketProgress, validateTicketInput,
  type Closure, type Progress, type TicketDeployFact,
} from "./ticketKernel";
import { bookingFacts, buildCalendar, environmentSpans, findSlots, MAX_CALENDAR_DAYS, OPEN_STATES, renderIcs, type FeedEvent } from "./calendarKernel";

export interface TicketCaller { organizationId: string; userId: string; isAdmin: boolean }
export interface TicketHttpOut { status: number; body: Record<string, unknown> }

const DAY = 86_400_000;
const fail = (status: number, error: string): TicketHttpOut => ({ status, body: { ok: false, error } });
const done = (data: Record<string, unknown> = {}): TicketHttpOut => ({ status: 200, body: { ok: true, data } });
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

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
      now: now.toISOString(), me: c.userId, canManageFeed: c.isAdmin,
      environments: environments.map((e) => ({ id: e.id, name: e.name, slug: e.slug, production: e.tier === "prod", requiresV19Ticket: (e.changeTicketRule as { provider?: string } | null)?.provider === "v19" })),
      tickets, needsYou: tickets.filter((t) => t.canDecide).length,
    });
  } catch (err) {
    return unavailable(err);
  }
}

async function openBookings(organizationId: string, environmentId: string, excludeId?: string) {
  return prisma.v19ChangeTicket.findMany({
    where: { organizationId, environmentId, state: { in: [...OPEN_STATES] }, windowEnd: { gt: new Date() }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, number: true, windowStart: true, windowEnd: true }, take: 200,
  });
}

async function recentHistory(organizationId: string, environmentId: string, days: number) {
  return prisma.deploymentExecution.findMany({
    where: { organizationId, environmentId, status: "completed", createdAt: { gt: new Date(Date.now() - days * DAY) } },
    select: { createdAt: true, conclusion: true }, take: 2000,
  });
}

export async function createTicket(c: TicketCaller, body: Record<string, unknown> | null): Promise<TicketHttpOut> {
  const now = new Date();
  const v = validateTicketInput(body, now);
  if (!v.ok) return fail(400, v.error);
  const input = v.value;
  const releaseRequestId = typeof body?.releaseRequestId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.releaseRequestId) ? body.releaseRequestId : null;
  try {
    const env = await prisma.environment.findFirst({ where: { id: input.environmentId, organizationId: c.organizationId }, select: { id: true, name: true, slug: true, tier: true, changeWindowRuleJson: true } });
    if (!env) return fail(404, "environment_not_found");
    const s = { start: input.windowStart.getTime(), end: input.windowEnd.getTime() };
    const [booked, history] = await Promise.all([openBookings(c.organizationId, env.id), recentHistory(c.organizationId, env.id, 30)]);
    const spans = environmentSpans(env.changeWindowRuleJson, s.start - DAY, Math.ceil((s.end - s.start) / DAY) + 2);
    const facts = bookingFacts(s, spans, booked.map((b) => ({ start: b.windowStart.getTime(), end: b.windowEnd.getTime(), key: ticketKey(b.number) })));
    const risk = assessRisk({
      production: env.tier === "prod", freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.length,
      recentDeploys: history.length, recentFailures: history.filter((h) => h.conclusion !== "success").length,
      hasRollbackPlan: !!input.rollbackPlan, hasCommit: !!input.commitSha,
    });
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
    const summary = action === "reject" ? `Rejected ${key} "${t.title}"` : result.state === "approved" ? `Approved ${key} "${t.title}"; it is ready to deploy in its window` : `Approved ${key} "${t.title}" (${result.approvals.length} of ${t.requiredApprovals})`;
    await audit(c, action === "reject" ? "change_ticket.rejected" : "change_ticket.approved", t.id, summary);
    return done({ state: result.state, approvals: result.approvals.length });
  } catch (err) {
    return unavailable(err);
  }
}

/** The change calendar for [from, from + days). */
export async function readCalendar(c: TicketCaller, q: { from?: string | null; days?: string | null }): Promise<TicketHttpOut> {
  const now = Date.now();
  const parsedFrom = q.from ? Date.parse(q.from) : NaN;
  const from = new Date(Number.isFinite(parsedFrom) ? parsedFrom : Math.floor(now / DAY) * DAY);
  const days = Math.max(1, Math.min(MAX_CALENDAR_DAYS, Number(q.days) || 7));
  const to = new Date(from.getTime() + days * DAY);
  try {
    const [environments, tickets, records, deploys] = await Promise.all([
      prisma.environment.findMany({ where: { organizationId: c.organizationId }, select: { id: true, name: true, slug: true, tier: true, changeWindowRuleJson: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }] }),
      prisma.v19ChangeTicket.findMany({ where: { organizationId: c.organizationId, windowStart: { lt: to }, windowEnd: { gt: from } }, take: 500 }),
      prisma.changeTicketRecord.findMany({ where: { organizationId: c.organizationId, windowStart: { not: null, lt: to }, windowEnd: { not: null, gt: from } }, orderBy: { createdAt: "desc" }, take: 500 }),
      prisma.deploymentExecution.findMany({ where: { organizationId: c.organizationId, createdAt: { lt: to, gt: new Date(from.getTime() - DAY) } }, select: { id: true, environmentId: true, repositoryFullName: true, createdAt: true, completedAt: true, status: true, conclusion: true, changeTicket: true }, orderBy: { createdAt: "desc" }, take: 1000 }),
    ]);
    // Jira/ServiceNow: one entry per ticket, from the record that decides its state.
    const byKey = new Map<string, typeof records>();
    for (const r of records) byKey.set(`${r.provider}:${r.ticketKey}`, [...(byKey.get(`${r.provider}:${r.ticketKey}`) ?? []), r]);
    const external = [...byKey.values()].flatMap((rs) => { const r = decidingRecord(rs); return r && r.windowStart && r.windowEnd ? [{ key: r.ticketKey, provider: r.provider, environmentSlug: r.environmentSlug, state: r.state, windowStart: r.windowStart, windowEnd: r.windowEnd }] : []; });
    const calendar = buildCalendar({
      environments: environments.map((e) => ({ id: e.id, slug: e.slug, name: e.name, production: e.tier === "prod", changeWindowRule: e.changeWindowRuleJson })),
      tickets: tickets.map((t) => ({ id: t.id, key: ticketKey(t.number), title: t.title, environmentId: t.environmentId, state: t.closedAt ? "closed" : t.state, risk: t.risk, windowStart: t.windowStart, windowEnd: t.windowEnd, requestedBy: t.requestedBy })),
      external,
      deploys: deploys.map((d) => ({ id: d.id, environmentId: d.environmentId, repositoryFullName: d.repositoryFullName, startedAt: d.createdAt, finishedAt: d.completedAt, status: d.status, conclusion: d.conclusion, changeTicket: d.changeTicket })),
      from, days,
    });
    return done({ ...calendar, now: new Date(now).toISOString() });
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
      booked: booked.map((b) => ({ start: b.windowStart.getTime(), end: b.windowEnd.getTime() })),
      history: history.map((h) => ({ at: h.createdAt, failed: h.conclusion !== "success" })),
    });
    return done({ environment: { id: env.id, name: env.name }, ...result, historyDeploys: history.length });
  } catch (err) {
    return unavailable(err);
  }
}

/* ---------- Calendar subscription link ---------- */

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function readFeedState(c: TicketCaller): Promise<TicketHttpOut> {
  try {
    const live = await prisma.changeCalendarFeed.findFirst({ where: { organizationId: c.organizationId, revokedAt: null }, select: { createdAt: true } });
    return done({ active: !!live, createdAt: iso(live?.createdAt), canManage: c.isAdmin });
  } catch (err) {
    return unavailable(err);
  }
}

/** A new link replaces any earlier one (old links stop working). The token is shown once. */
export async function createFeed(c: TicketCaller, origin: string): Promise<TicketHttpOut> {
  if (!c.isAdmin) return fail(403, "workspace_admin_required");
  try {
    const token = randomBytes(24).toString("base64url");
    await prisma.$transaction([
      prisma.changeCalendarFeed.updateMany({ where: { organizationId: c.organizationId, revokedAt: null }, data: { revokedAt: new Date() } }),
      prisma.changeCalendarFeed.create({ data: { organizationId: c.organizationId, tokenHash: hashToken(token), createdBy: c.userId } }),
    ]);
    await audit(c, "change_calendar.feed_created", c.organizationId, "Created a change-calendar subscription link (earlier links stop working)");
    return done({ url: `${origin}/api/calendar/${token}/changes.ics` });
  } catch (err) {
    return unavailable(err);
  }
}

export async function revokeFeed(c: TicketCaller): Promise<TicketHttpOut> {
  if (!c.isAdmin) return fail(403, "workspace_admin_required");
  try {
    const r = await prisma.changeCalendarFeed.updateMany({ where: { organizationId: c.organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (r.count) await audit(c, "change_calendar.feed_revoked", c.organizationId, "Turned off the change-calendar subscription link");
    return done({ revoked: r.count });
  } catch (err) {
    return unavailable(err);
  }
}

/**
 * The feed body for a valid token, or null. It carries booked changes and freezes for 14 days back and
 * 60 days ahead: titles, environments, windows and states only (no plans, commits or people).
 */
export async function feedIcs(token: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const feed = await prisma.changeCalendarFeed.findUnique({ where: { tokenHash: hashToken(token) }, select: { organizationId: true, revokedAt: true } });
  if (!feed || feed.revokedAt) return null;
  const now = new Date();
  const from = new Date(now.getTime() - 14 * DAY), to = new Date(now.getTime() + 60 * DAY);
  const [environments, tickets] = await Promise.all([
    prisma.environment.findMany({ where: { organizationId: feed.organizationId }, select: { id: true, name: true, changeWindowRuleJson: true } }),
    prisma.v19ChangeTicket.findMany({ where: { organizationId: feed.organizationId, state: { in: ["awaiting_approval", "approved", "closed"] }, windowStart: { lt: to }, windowEnd: { gt: from } }, take: 500 }),
  ]);
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  const events: FeedEvent[] = tickets.map((t) => {
    const key = ticketKey(t.number);
    const closure = parseClosure(t.closure);
    const status = closure ? `closed: ${closure.outcome.replaceAll("_", " ")}` : t.state === "approved" ? "approved" : "waiting for approval";
    return { uid: `${t.id}@change-tickets.v19`, start: t.windowStart, end: t.windowEnd, tentative: t.state === "awaiting_approval",
      summary: `${key} ${t.title} (${envName.get(t.environmentId) ?? t.environmentSlug})`, description: `${t.risk} risk, ${status}. Open it in V19: Tickets → Change requests.` };
  });
  for (const e of environments) {
    for (const f of environmentSpans(e.changeWindowRuleJson, from.getTime(), 74).freezes) {
      events.push({ uid: `freeze-${e.id}-${f.start}@change-calendar.v19`, start: new Date(f.start), end: new Date(f.end), summary: `Freeze: ${e.name}`, description: `${f.reason}. Deploys to ${e.name} are refused while it lasts.` });
    }
  }
  return renderIcs("V19 changes", events, now);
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
