/**
 * V19 change tickets: HTTP handlers shared by the cockpit (/api/control/...) and the desktop app
 * (/api/desktop/...). Any member raises a ticket and asks for free slots; the environment's approvers
 * (its approver group, or owners and admins) decide; the requester or an admin withdraws. Each ticket
 * books a slot on the deploy calendar (lib/deployCalendar) so there is one calendar; the slot is
 * cancelled when the ticket is withdrawn or rejected. Everything is audited.
 */
import "server-only";

import { after } from "next/server";
import { Resend } from "resend";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  assessRisk, canCancel, closureJson, decideTicket, parseApprovals, parseClosure, rescheduleOutcome, rescheduleRefusal, ticketKey, ticketProgress, validateTicketInput,
  type Closure, type Progress, type TicketDeployFact, type ValidTicketInput,
} from "./ticketKernel";
import { bookingFacts, environmentSpans, findSlots, OPEN_STATES } from "./calendarKernel";
import {
  approvalsFor, approveStandard, deployedAtOf, isStandardApprover, overdueReviewEmail, parseChangeType, parseReview, retireStandard, reviewDueAt, reviewEmergency, reviewOverdue, reviewOwed,
  standardApprover, standardFit, validateEmergency, validateStandardInput, type ChangeType,
} from "./changeTypes";
import { REVIEW_HOURS } from "./ticketKernel";
import { ticketStanding, type ApiTicketRequest } from "./ticketApi";
import { ticketMetrics, ticketsCsv } from "./changeMetrics";
import { resendSendOptions } from "@/lib/email/resendSend";
import { emailTicketApprovalRequest, emailTicketDecision } from "@/lib/releaseops/releaseEmailNotificationsServer";
import { shuffleInPlace } from "@/lib/cron/fairOrder";

export interface TicketCaller { organizationId: string; userId: string; isAdmin: boolean; /** Set when a pipeline acts through an API key: named in every audit entry. */ via?: string }
export interface TicketHttpOut { status: number; body: Record<string, unknown> }

const DAY = 86_400_000;
const fail = (status: number, error: string): TicketHttpOut => ({ status, body: { ok: false, error } });
const done = (data: Record<string, unknown> = {}): TicketHttpOut => ({ status: 200, body: { ok: true, data } });

function isMissingTable(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "P2021" || code === "P2022" || /does not exist/i.test(String((err as Error | null)?.message ?? ""));
}
const unavailable = (err: unknown) => (isMissingTable(err) ? fail(503, "migration_pending") : fail(503, "change_tickets_unavailable"));

const audit = (c: { organizationId: string; userId: string; via?: string }, kind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: c.organizationId, kind, subjectKind: "change_ticket", subjectId, summary: c.via ? `${summary} (through ${c.via})` : summary, actorUserId: c.userId }).catch(() => undefined);

/** Emails go out once the response has been sent, so raising or deciding a ticket never waits on the mail provider. */
function afterResponse(work: () => Promise<unknown>): void {
  const run = () => work().then(() => undefined, () => undefined);
  try { after(run); } catch { void run(); }
}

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

const deployedAt = (p: Progress) => deployedAtOf(p, REVIEW_HOURS);

type StandardRow = Awaited<ReturnType<typeof prisma.v19StandardChange.findMany>>[number];
async function standardChanges(organizationId: string): Promise<StandardRow[]> {
  try {
    return await prisma.v19StandardChange.findMany({ where: { organizationId }, orderBy: [{ state: "asc" }, { name: "asc" }], take: 200 });
  } catch {
    return []; // best-effort: before the round 3 migration there are none
  }
}

/** Tickets with a window in the last 60 days or later, newest window first. */
/** The ticket list reaches 60 days back by window, so 30 days by raising is always complete (up to its 200 rows). */
const METRICS_DAYS = 30;
const EXPORT_MAX_DAYS = 400;

/** Every ticket raised between two dates as CSV, for an auditor. Owners and admins; at most 5,000 rows, said in the header. */
export async function exportTickets(c: TicketCaller, q: { from?: string | null; to?: string | null }): Promise<{ ok: true; csv: string; rows: number; capped: boolean } | { ok: false; status: number; error: string }> {
  if (!c.isAdmin) return { ok: false, status: 403, error: "owner_or_admin_required" };
  // A plain date for "to" includes that whole day.
  const to = q.to ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(q.to) ? Date.parse(q.to) + DAY : q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - 90 * DAY);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to || to.getTime() - from.getTime() > EXPORT_MAX_DAYS * DAY) return { ok: false, status: 400, error: "invalid_range" };
  try {
    const [rows, environments, names, standards] = await Promise.all([
      prisma.v19ChangeTicket.findMany({ where: { organizationId: c.organizationId, createdAt: { gte: from, lt: to } }, orderBy: { number: "asc" }, take: 5001 }),
      prisma.environment.findMany({ where: { organizationId: c.organizationId }, select: { id: true, name: true } }),
      memberNames(c.organizationId),
      standardChanges(c.organizationId),
    ]);
    const capped = rows.length > 5000;
    const kept = rows.slice(0, 5000);
    const envName = new Map(environments.map((e) => [e.id, e.name]));
    const standardName = new Map(standards.map((sc) => [sc.id, sc.name]));
    const person = (id: string) => isStandardApprover(id) ? `Standard change "${standardName.get(id.slice("standard:".length)) ?? "retired"}"` : names.get(id) ?? "Former member";
    const csv = ticketsCsv(kept.map((t) => {
      const closure = parseClosure(t.closure);
      const review = parseReview(t.review);
      return {
        key: ticketKey(t.number), title: t.title, environment: envName.get(t.environmentId) ?? t.environmentSlug, changeType: t.changeType, risk: t.risk,
        riskReasons: Array.isArray(t.riskReasons) ? t.riskReasons.map(String) : [], requestedBy: person(t.requestedBy), raisedAt: t.createdAt.toISOString(),
        windowStart: t.windowStart.toISOString(), windowEnd: t.windowEnd.toISOString(), requiredApprovals: t.requiredApprovals,
        approvals: parseApprovals(t.approvals).map((a) => ({ name: person(a.userId), at: a.at })), state: t.state,
        decidedBy: t.decidedBy ? person(t.decidedBy) : null, decisionNote: t.decisionNote,
        outcome: closure?.outcome ?? null, closedAt: closure ? closure.closedAt.toISOString() : null,
        deploymentId: closure?.deploymentId ?? null, incidentIds: closure?.incidentIds ?? [],
        emergencyReason: t.emergencyReason, review: review ? { name: person(review.userId), at: review.at, note: review.note } : null,
        standardChange: t.standardChangeId ? standardName.get(t.standardChangeId) ?? "retired" : null,
        repository: t.repositoryFullName, commit: t.commitSha, rollbackPlan: t.rollbackPlan,
      };
    }));
    await audit(c, "change_ticket.exported", c.organizationId, `Exported ${kept.length} V19 change tickets raised ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`);
    return { ok: true, csv: capped ? `# First 5000 tickets only; narrow the dates for the rest\r\n${csv}` : csv, rows: kept.length, capped };
  } catch {
    return { ok: false, status: 503, error: "change_tickets_unavailable" };
  }
}

export async function readTickets(c: TicketCaller): Promise<TicketHttpOut> {
  try {
    const now = new Date();
    const [rows, environments, names, standards] = await Promise.all([
      prisma.v19ChangeTicket.findMany({ where: { organizationId: c.organizationId, windowEnd: { gt: new Date(now.getTime() - 60 * DAY) } }, orderBy: { windowStart: "desc" }, take: 200 }),
      prisma.environment.findMany({ where: { organizationId: c.organizationId }, select: { id: true, name: true, slug: true, tier: true, changeTicketRule: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }] }),
      memberNames(c.organizationId),
      standardChanges(c.organizationId),
    ]);
    const standardName = new Map(standards.map((sc) => [sc.id, sc.name]));
    const approverName = (userId: string) => isStandardApprover(userId) ? `Standard change "${standardName.get(userId.slice("standard:".length)) ?? "retired"}"` : names.get(userId) ?? "Former member";
    const [facts, approver] = await Promise.all([deployFacts(c.organizationId, rows), approverCheck(c, environments.map((e) => e.id))]);
    const envName = new Map(environments.map((e) => [e.id, e.name]));
    const tickets = rows.map((t) => {
      const approvals = parseApprovals(t.approvals);
      const progress = ticketProgress(t, facts.get(t.number) ?? [], now, parseClosure(t.closure));
      const canDecide = t.state === "awaiting_approval" && t.requestedBy !== c.userId && !approvals.some((a) => a.userId === c.userId) && (approver.get(t.environmentId) ?? false) && t.windowEnd > now;
      const review = parseReview(t.review);
      const deployed = deployedAt(progress);
      const owed = reviewOwed({ changeType: t.changeType, review, deployedAt: deployed });
      return {
        id: t.id, key: ticketKey(t.number), title: t.title, summary: t.summary, state: t.state, risk: t.risk, riskReasons: Array.isArray(t.riskReasons) ? t.riskReasons : [],
        environmentId: t.environmentId, environmentName: envName.get(t.environmentId) ?? t.environmentSlug, environmentSlug: t.environmentSlug,
        windowStart: t.windowStart.toISOString(), windowEnd: t.windowEnd.toISOString(), repositoryFullName: t.repositoryFullName, commitSha: t.commitSha,
        rollbackPlan: t.rollbackPlan, testPlan: t.testPlan, requiredApprovals: t.requiredApprovals,
        requestedBy: { id: t.requestedBy, name: names.get(t.requestedBy) ?? "Former member" },
        approvals: approvals.map((a) => ({ ...a, name: approverName(a.userId) })),
        changeType: parseChangeType(t.changeType), emergencyReason: t.emergencyReason,
        standardChange: t.standardChangeId ? { id: t.standardChangeId, name: standardName.get(t.standardChangeId) ?? "A retired standard change" } : null,
        review: review ? { ...review, name: names.get(review.userId) ?? "Former member" } : null,
        reviewDueAt: owed && deployed ? reviewDueAt(deployed).toISOString() : null,
        canReview: owed && t.requestedBy !== c.userId && (approver.get(t.environmentId) ?? false),
        decidedBy: t.decidedBy ? names.get(t.decidedBy) ?? "Former member" : null, decisionNote: t.decisionNote,
        progress: progressJson(progress), createdAt: t.createdAt.toISOString(),
        canDecide, canCancel: canCancel(t, c) && progress.phase !== "closed",
        canReschedule: canCancel(t, c) && (progress.phase === "awaiting_approval" || progress.phase === "scheduled" || progress.phase === "window_open"),
      };
    });
    return done({
      now: now.toISOString(), me: c.userId,
      environments: environments.map((e) => ({ id: e.id, name: e.name, slug: e.slug, production: e.tier === "prod", requiresV19Ticket: (e.changeTicketRule as { provider?: string } | null)?.provider === "v19" })),
      tickets, needsYou: tickets.filter((t) => t.canDecide || t.canReview).length,
      metrics: ticketMetrics(rows.map((t, i) => ({
        number: t.number, state: t.state, changeType: t.changeType, createdAt: t.createdAt, closure: parseClosure(t.closure),
        approvals: parseApprovals(t.approvals), reviewOverdue: !!tickets[i]!.reviewDueAt && Date.parse(tickets[i]!.reviewDueAt!) < now.getTime(),
      })), now, METRICS_DAYS),
      isAdmin: c.isAdmin,
      standardChanges: standards.filter((sc) => c.isAdmin || sc.state === "active").map((sc) => ({
        id: sc.id, name: sc.name, description: sc.description, environmentId: sc.environmentId, environmentName: envName.get(sc.environmentId) ?? "Removed environment",
        repositoryFullName: sc.repositoryFullName, maxMinutes: sc.maxMinutes, rollbackPlan: sc.rollbackPlan, state: sc.state,
        proposedBy: names.get(sc.proposedBy) ?? "Former member", approvedBy: sc.approvedBy ? names.get(sc.approvedBy) ?? "Former member" : null,
        canApprove: approveStandard(sc, c).ok, canRetire: retireStandard(sc, c).ok,
      })),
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

/** Moves the ticket's slot with its window; books one when the ticket had none. Best effort. */
async function moveCalendarSlot(c: TicketCaller, slotId: string | null, t: Parameters<typeof bookCalendarSlot>[1]) {
  try {
    if (slotId) {
      const r = await prisma.deploySlot.updateMany({ where: { id: slotId, organizationId: c.organizationId, status: "booked" }, data: { startsAt: t.windowStart, endsAt: t.windowEnd } });
      if (r.count === 1) return;
    }
  } catch { /* fall through to a fresh booking */ }
  await bookCalendarSlot(c, t);
}

async function recentHistory(organizationId: string, environmentId: string, days: number) {
  return prisma.deploymentExecution.findMany({
    where: { organizationId, environmentId, status: "completed", createdAt: { gt: new Date(Date.now() - days * DAY) } },
    select: { createdAt: true, conclusion: true }, take: 2000,
  });
}

/** Risk for a ticket as typed: the same facts and rules whether it is previewed or raised. */
async function scoreTicket(c: TicketCaller, input: ValidTicketInput, excludeTicketId?: string) {
  const env = await prisma.environment.findFirst({ where: { id: input.environmentId, organizationId: c.organizationId }, select: { id: true, name: true, slug: true, tier: true, changeWindowRuleJson: true } });
  if (!env) return null;
  const s = { start: input.windowStart.getTime(), end: input.windowEnd.getTime() };
  const [booked, history] = await Promise.all([openBookings(c.organizationId, env.id, excludeTicketId), recentHistory(c.organizationId, env.id, 30)]);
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
 * What the change type does to a ticket. Emergency: a reason, a short window, one approver. Standard: the
 * named template, approved at once when it fits, otherwise a normal change with the reasons it didn't fit.
 */
interface TypeOutcome {
  changeType: ChangeType; requiredApprovals: number; preApproved: StandardRow | null;
  emergencyReason: string | null; standardMisfit: string[]; reasons: string[];
}
async function applyChangeType(c: TicketCaller, body: Record<string, unknown> | null, input: ValidTicketInput, conflicts: { freeze: string | null; outsideWindows: boolean; overlapping: number }, risk: { reasons: string[]; requiredApprovals: number }):
  Promise<{ ok: true; value: TypeOutcome } | { ok: false; status: number; error: string }> {
  const type = parseChangeType(body?.changeType);
  if (type === "emergency") {
    const e = validateEmergency(body?.emergencyReason, input.windowStart, input.windowEnd);
    if (!e.ok) return { ok: false, status: 400, error: e.error };
    return { ok: true, value: { changeType: "emergency", requiredApprovals: approvalsFor("emergency", risk.requiredApprovals), preApproved: null, emergencyReason: e.reason, standardMisfit: [],
      reasons: ["Emergency change: one approver decides, whatever the risk, and someone other than you reviews it after it is deployed.", ...risk.reasons] } };
  }
  if (type === "standard") {
    const id = typeof body?.standardChangeId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.standardChangeId) ? body.standardChangeId : null;
    const sc = id ? await prisma.v19StandardChange.findFirst({ where: { id, organizationId: c.organizationId } }) : null;
    if (!sc) return { ok: false, status: 404, error: "standard_not_found" };
    const misfit = standardFit(sc, input, conflicts);
    if (!misfit.length) {
      return { ok: true, value: { changeType: "standard", requiredApprovals: 1, preApproved: sc, emergencyReason: null, standardMisfit: [],
        reasons: [`Pre-approved as the standard change "${sc.name}": it fits the environment, repository and length that were approved, with no freeze, closed window or overlapping change.`, ...risk.reasons] } };
    }
    return { ok: true, value: { changeType: "normal", requiredApprovals: risk.requiredApprovals, preApproved: null, emergencyReason: null, standardMisfit: misfit, reasons: risk.reasons } };
  }
  return { ok: true, value: { changeType: "normal", requiredApprovals: risk.requiredApprovals, preApproved: null, emergencyReason: null, standardMisfit: [], reasons: risk.reasons } };
}

/** A standard change fills what the person left empty: its repository and its rollback plan. */
async function withStandardDefaults(c: TicketCaller, body: Record<string, unknown> | null): Promise<Record<string, unknown> | null> {
  if (!body || parseChangeType(body.changeType) !== "standard" || typeof body.standardChangeId !== "string") return body;
  const sc = await prisma.v19StandardChange.findFirst({ where: { id: body.standardChangeId, organizationId: c.organizationId }, select: { environmentId: true, repositoryFullName: true, rollbackPlan: true } }).catch(() => null);
  if (!sc) return body;
  const empty = (v: unknown) => typeof v !== "string" || !v.trim();
  return { ...body, environmentId: empty(body.environmentId) ? sc.environmentId : body.environmentId, repositoryFullName: empty(body.repositoryFullName) ? sc.repositoryFullName : body.repositoryFullName, rollbackPlan: empty(body.rollbackPlan) ? sc.rollbackPlan : body.rollbackPlan };
}

/**
 * What the ticket would be rated if raised now, while the person is still typing. Saves nothing and
 * writes no audit entry. Input that isn't complete yet comes back as { incomplete: <reason> } so the
 * form can say what is missing without an error.
 */
export async function previewTicket(c: TicketCaller, rawBody: Record<string, unknown> | null): Promise<TicketHttpOut> {
  try {
    const body = await withStandardDefaults(c, rawBody);
    const v = validateTicketInput({ ...body, title: "preview" }, new Date());
    if (!v.ok) return done({ incomplete: v.error });
    const scored = await scoreTicket(c, v.value);
    if (!scored) return fail(404, "environment_not_found");
    const { facts, risk } = scored;
    const typed = await applyChangeType(c, { ...body, emergencyReason: parseChangeType(body?.changeType) === "emergency" ? (typeof body?.emergencyReason === "string" && body.emergencyReason.trim() ? body.emergencyReason : "preview") : undefined }, v.value, { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.length }, risk);
    if (!typed.ok) return done({ incomplete: typed.error });
    const t = typed.value;
    return done({ risk: risk.risk, riskReasons: t.reasons, requiredApprovals: t.requiredApprovals, changeType: t.changeType, preApproved: !!t.preApproved, standardMisfit: t.standardMisfit, conflicts: { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.map((o) => o.key) } });
  } catch (err) {
    return unavailable(err);
  }
}

export async function createTicket(c: TicketCaller, rawBody: Record<string, unknown> | null): Promise<TicketHttpOut> {
  const now = new Date();
  const releaseRequestId = typeof rawBody?.releaseRequestId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(rawBody.releaseRequestId) ? rawBody.releaseRequestId : null;
  try {
    const body = await withStandardDefaults(c, rawBody);
    const v = validateTicketInput(body, now);
    if (!v.ok) return fail(400, v.error);
    const input = v.value;
    const scored = await scoreTicket(c, input);
    if (!scored) return fail(404, "environment_not_found");
    const { env, facts, risk } = scored;
    const typed = await applyChangeType(c, body, input, { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.length }, risk);
    if (!typed.ok) return fail(typed.status, typed.error);
    const ct = typed.value;
    const preApproval = ct.preApproved ? [{ userId: standardApprover(ct.preApproved.id), at: now.toISOString(), note: `Pre-approved as the standard change "${ct.preApproved.name}".` }] : [];
    let created: { id: string; number: number } | null = null;
    for (let attempt = 0; attempt < 4 && !created; attempt++) {
      try {
        created = await prisma.$transaction(async (tx) => {
          const last = await tx.v19ChangeTicket.findFirst({ where: { organizationId: c.organizationId }, orderBy: { number: "desc" }, select: { number: true } });
          return tx.v19ChangeTicket.create({
            data: {
              organizationId: c.organizationId, number: (last?.number ?? 0) + 1, title: input.title, summary: input.summary, environmentId: env.id, environmentSlug: env.slug,
              windowStart: input.windowStart, windowEnd: input.windowEnd, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha,
              rollbackPlan: input.rollbackPlan, testPlan: input.testPlan, risk: risk.risk, riskReasons: ct.reasons, requiredApprovals: ct.requiredApprovals,
              requestedBy: c.userId, releaseRequestId,
              changeType: ct.changeType, emergencyReason: ct.emergencyReason, standardChangeId: ct.preApproved?.id ?? null,
              ...(ct.preApproved ? { state: "approved", approvals: preApproval } : {}),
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
    const how = ct.preApproved ? `standard change "${ct.preApproved.name}", pre-approved`
      : `${ct.changeType === "emergency" ? "emergency, " : ""}${risk.risk} risk, ${ct.requiredApprovals} approval${ct.requiredApprovals === 1 ? "" : "s"} needed`;
    await audit(c, "change_ticket.raised", created.id, `Raised ${key} "${input.title}" for ${env.name} (${how})`);
    if (!ct.preApproved) {
      const raised = { id: created.id, organizationId: c.organizationId, number: created.number, title: input.title, environmentId: env.id, windowStart: input.windowStart, windowEnd: input.windowEnd, risk: risk.risk, requiredApprovals: ct.requiredApprovals, approvals: [], emergencyReason: ct.emergencyReason, requestedBy: c.userId };
      afterResponse(() => emailTicketApprovalRequest(raised));
    }
    return done({ id: created.id, key, risk: risk.risk, riskReasons: ct.reasons, requiredApprovals: ct.requiredApprovals, changeType: ct.changeType, preApproved: !!ct.preApproved, standardMisfit: ct.standardMisfit, conflicts: { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.map((o) => o.key) } });
  } catch (err) {
    return unavailable(err);
  }
}

export async function decide(c: TicketCaller, body: Record<string, unknown> | null): Promise<TicketHttpOut> {
  const id = typeof body?.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.id) ? body.id : null;
  const action = body?.action;
  if (!id || (action !== "approve" && action !== "reject" && action !== "cancel" && action !== "review")) return fail(400, "invalid_payload");
  const note = typeof body?.note === "string" ? body.note : null;
  try {
    const now = new Date();
    const t = await prisma.v19ChangeTicket.findFirst({ where: { id, organizationId: c.organizationId } });
    if (!t) return fail(404, "ticket_not_found");
    const key = ticketKey(t.number);
    if (action === "review") {
      const progress = ticketProgress(t, (await deployFacts(c.organizationId, [t])).get(t.number) ?? [], now, parseClosure(t.closure));
      const canApprove = (await approverCheck(c, [t.environmentId])).get(t.environmentId) ?? false;
      const result = reviewEmergency({ changeType: t.changeType, requestedBy: t.requestedBy, review: parseReview(t.review), deployedAt: deployedAt(progress) }, note, { userId: c.userId, canApprove }, now);
      if (!result.ok) return fail(result.error === "not_an_approver" || result.error === "own_ticket" ? 403 : result.error === "review_note_required" || result.error === "note_too_long" ? 400 : 409, result.error);
      const r = await prisma.v19ChangeTicket.updateMany({ where: { id, organizationId: c.organizationId, updatedAt: t.updatedAt }, data: { review: result.review as unknown as object } });
      if (r.count !== 1) return fail(409, "ticket_changed");
      await audit(c, "change_ticket.reviewed", t.id, `Reviewed emergency ${key} "${t.title}": ${result.review.note.slice(0, 200)}`);
      return done({ reviewed: true });
    }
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
    if (result.state !== "awaiting_approval") afterResponse(() => emailTicketDecision(t, { approved: result.state === "approved", decidedBy: c.userId, note: note?.trim() || null }));
    const summary = action === "reject" ? `Rejected ${key} "${t.title}"` : result.state === "approved" ? `Approved ${key} "${t.title}"; it is ready to deploy in its window` : `Approved ${key} "${t.title}" (${result.approvals.length} of ${t.requiredApprovals})`;
    await audit(c, action === "reject" ? "change_ticket.rejected" : "change_ticket.approved", t.id, summary);
    return done({ state: result.state, approvals: result.approvals.length });
  } catch (err) {
    return unavailable(err);
  }
}

/**
 * Moves a ticket's window instead of withdrawing it and raising it again. The risk is scored afresh
 * for the new window, the slot on the deploy calendar moves with it, and approvals are kept only when
 * the new window lies inside the approved one (`rescheduleOutcome`). A standard change stays
 * pre-approved while it still fits; when it no longer does it becomes a normal change.
 */
export async function rescheduleTicket(c: TicketCaller, body: Record<string, unknown> | null): Promise<TicketHttpOut> {
  const id = typeof body?.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.id) ? body.id : null;
  if (!id) return fail(400, "invalid_payload");
  const preview = body?.preview === true;
  try {
    const now = new Date();
    const t = await prisma.v19ChangeTicket.findFirst({ where: { id, organizationId: c.organizationId } });
    if (!t) return fail(404, "ticket_not_found");
    const key = ticketKey(t.number);
    const v = validateTicketInput({ title: t.title, summary: t.summary, environmentId: t.environmentId, windowStart: body?.windowStart, windowEnd: body?.windowEnd, repositoryFullName: t.repositoryFullName, commitSha: t.commitSha, rollbackPlan: t.rollbackPlan, testPlan: t.testPlan }, now);
    if (!v.ok) return fail(400, v.error);
    const input = v.value;
    const progress = ticketProgress(t, (await deployFacts(c.organizationId, [t])).get(t.number) ?? [], now, parseClosure(t.closure));
    const refusal = rescheduleRefusal(t, progress.phase, input, c);
    if (refusal) return fail(refusal === "cannot_reschedule" ? 403 : 409, refusal);
    const scored = await scoreTicket(c, input, t.id);
    if (!scored) return fail(404, "environment_not_found");
    const { env, facts, risk } = scored;
    const conflicts = { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.length };
    const was = parseChangeType(t.changeType);
    const typed = await applyChangeType(c, { changeType: was, emergencyReason: t.emergencyReason, standardChangeId: t.standardChangeId }, input, conflicts, risk);
    if (!typed.ok) return fail(typed.status, typed.error);
    const ct = typed.value;
    const before = parseApprovals(t.approvals);
    const outcome = ct.preApproved
      ? { state: "approved" as const, approvals: before.filter((a) => isStandardApprover(a.userId)), approvalsCleared: 0 }
      : rescheduleOutcome({ windowStart: t.windowStart, windowEnd: t.windowEnd, approvals: before.filter((a) => !isStandardApprover(a.userId)) }, { ...input, requiredApprovals: ct.requiredApprovals });
    const answer = { key, state: outcome.state, risk: risk.risk, riskReasons: ct.reasons, requiredApprovals: ct.requiredApprovals, changeType: ct.changeType, approvalsKept: outcome.approvals.length, approvalsCleared: outcome.approvalsCleared, standardMisfit: ct.standardMisfit, conflicts: { freeze: facts.freeze, outsideWindows: facts.outsideWindows, overlapping: facts.overlapping.map((o) => o.key) } };
    if (preview) return done(answer);
    const r = await prisma.v19ChangeTicket.updateMany({
      where: { id, organizationId: c.organizationId, updatedAt: t.updatedAt, state: { in: ["awaiting_approval", "approved"] } },
      data: {
        windowStart: input.windowStart, windowEnd: input.windowEnd, risk: risk.risk, riskReasons: ct.reasons, requiredApprovals: ct.requiredApprovals,
        state: outcome.state, approvals: outcome.approvals as unknown as object[], changeType: ct.changeType, standardChangeId: ct.preApproved?.id ?? null,
        ...(outcome.state === "awaiting_approval" ? { decidedBy: null, decisionNote: null } : {}),
      },
    });
    if (r.count !== 1) return fail(409, "ticket_changed");
    await moveCalendarSlot(c, t.deploySlotId, { id: t.id, key, title: t.title, environmentId: env.id, windowStart: input.windowStart, windowEnd: input.windowEnd, repositoryFullName: t.repositoryFullName, commitSha: t.commitSha });
    const again = outcome.state === "awaiting_approval" && t.state === "approved";
    await audit(c, "change_ticket.rescheduled", t.id, `Moved ${key} "${t.title}" from ${t.windowStart.toISOString()}–${t.windowEnd.toISOString()} to ${input.windowStart.toISOString()}–${input.windowEnd.toISOString()} (${risk.risk} risk${outcome.approvalsCleared ? `; ${outcome.approvalsCleared} approval${outcome.approvalsCleared === 1 ? "" : "s"} cleared, it needs approval again` : outcome.state === "approved" ? "; still approved" : ""})`);
    if (outcome.state === "awaiting_approval") {
      const moved = { id: t.id, organizationId: c.organizationId, number: t.number, title: t.title, environmentId: env.id, windowStart: input.windowStart, windowEnd: input.windowEnd, risk: risk.risk, requiredApprovals: ct.requiredApprovals, approvals: outcome.approvals, emergencyReason: t.emergencyReason, requestedBy: t.requestedBy };
      afterResponse(() => emailTicketApprovalRequest(moved, { moved: true }));
    }
    return done({ ...answer, needsApprovalAgain: again });
  } catch (err) {
    return unavailable(err);
  }
}

/**
 * Standard changes: an owner or admin proposes one, a second owner or admin approves it, any owner or
 * admin retires it. Tickets already raised from a retired one keep their approval.
 */
export async function manageStandard(c: TicketCaller, body: Record<string, unknown> | null): Promise<TicketHttpOut> {
  if (!c.isAdmin) return fail(403, "admins_only");
  const action = body?.action;
  try {
    if (action === "standard_propose") {
      const v = validateStandardInput(body);
      if (!v.ok) return fail(400, v.error);
      const env = await prisma.environment.findFirst({ where: { id: v.value.environmentId, organizationId: c.organizationId }, select: { name: true } });
      if (!env) return fail(404, "environment_not_found");
      const sc = await prisma.v19StandardChange.create({ data: { organizationId: c.organizationId, ...v.value, proposedBy: c.userId }, select: { id: true } });
      await audit(c, "change_ticket.standard_proposed", sc.id, `Proposed the standard change "${v.value.name}" for ${env.name} (up to ${v.value.maxMinutes} minutes${v.value.repositoryFullName ? `, ${v.value.repositoryFullName} only` : ""}); a second owner or admin has to approve it`);
      return done({ id: sc.id, state: "proposed" });
    }
    if (action !== "standard_approve" && action !== "standard_retire") return fail(400, "invalid_payload");
    const id = typeof body?.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.id) ? body.id : null;
    const sc = id ? await prisma.v19StandardChange.findFirst({ where: { id, organizationId: c.organizationId } }) : null;
    if (!sc) return fail(404, "standard_not_found");
    const now = new Date();
    if (action === "standard_approve") {
      const ok = approveStandard(sc, c);
      if (!ok.ok) return fail(ok.error === "own_standard" ? 403 : 409, ok.error);
      const r = await prisma.v19StandardChange.updateMany({ where: { id: sc.id, organizationId: c.organizationId, state: "proposed" }, data: { state: "active", approvedBy: c.userId, approvedAt: now } });
      if (r.count !== 1) return fail(409, "ticket_changed");
      await audit(c, "change_ticket.standard_approved", sc.id, `Approved the standard change "${sc.name}"; tickets that fit it are now approved when raised`);
      return done({ state: "active" });
    }
    const ok = retireStandard(sc, c);
    if (!ok.ok) return fail(409, ok.error);
    const r = await prisma.v19StandardChange.updateMany({ where: { id: sc.id, organizationId: c.organizationId, state: { not: "retired" } }, data: { state: "retired", retiredBy: c.userId, retiredAt: now } });
    if (r.count !== 1) return fail(409, "ticket_changed");
    await audit(c, "change_ticket.standard_retired", sc.id, `Retired the standard change "${sc.name}"`);
    return done({ state: "retired" });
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
/** Time the hourly sweep may spend closing tickets before it leaves the rest for the next hour. */
export const SWEEP_BUDGET_MS = 45_000;
/** Open tickets read per pass, half the oldest and half the newest by window start. */
const SWEEP_READ = 150;

export async function sweepTickets(
  now: Date,
  send: SendEmail = resendSend,
  opts: { clock?: () => number; budgetMs?: number; nudgeSend?: SendEmail } = {},
): Promise<{ closed: number; reminded: number; nudged: number; deferredWorkspaces: number }> {
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? SWEEP_BUDGET_MS);
  const where = { closedAt: null, state: { in: ["awaiting_approval", "approved"] }, windowStart: { lt: now } };
  // Oldest and newest: tickets whose deploy never finishes stay open and oldest forever, so reading
  // only the oldest would let a pile of them keep newer tickets from ever closing.
  const [oldest, newest] = await Promise.all([
    prisma.v19ChangeTicket.findMany({ where, orderBy: { windowStart: "asc" }, take: SWEEP_READ }),
    prisma.v19ChangeTicket.findMany({ where, orderBy: { windowStart: "desc" }, take: SWEEP_READ }),
  ]);
  const open = [...new Map([...oldest, ...newest].map((t) => [t.id, t])).values()];
  const byOrg = new Map<string, typeof open>();
  for (const t of open) byOrg.set(t.organizationId, [...(byOrg.get(t.organizationId) ?? []), t]);
  let closed = 0;
  let deferredWorkspaces = 0;
  // Shuffled so a sweep that runs out of time leaves out different workspaces each hour.
  // One workspace whose deploy facts can't be read waits for the next hour; the others still close.
  for (const [organizationId, tickets] of shuffleInPlace([...byOrg])) {
    if (clock() >= deadline) { deferredWorkspaces += 1; continue; }
    let facts: Map<number, TicketDeployFact[]>;
    try { facts = await deployFacts(organizationId, tickets); } catch { continue; /* next hour */ }
    for (const t of tickets) {
      // One ticket that fails to close never stops the others in its workspace.
      try {
        const p = ticketProgress(t, facts.get(t.number) ?? [], now, null);
        if (p.phase !== "closed") continue;
        const closure: Closure = p.closure;
        const r = await prisma.v19ChangeTicket.updateMany({ where: { id: t.id, closedAt: null, updatedAt: t.updatedAt }, data: { state: "closed", closure: closureJson(closure), closedAt: closure.closedAt } });
        if (r.count !== 1) continue;
        closed += 1;
        await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "change_ticket.closed", subjectKind: "change_ticket", subjectId: t.id, summary: `Closed ${ticketKey(t.number)} "${t.title}": ${closure.outcome.replaceAll("_", " ")}. ${closure.summary}`, actorUserId: "system" }).catch(() => undefined);
      } catch (err) {
        console.error("[v19-change-tickets] could not close ticket", t.id, err instanceof Error ? err.message : "error");
      }
    }
  }
  return { closed, reminded: await remindOverdueReviews(now, send), nudged: await nudgeWaitingApprovals(now, opts.nudgeSend), deferredWorkspaces };
}

/* ---------- Still waiting for approval as the window opens: one follow-up ---------- */

/** A ticket raised at least this long ago gets the follow-up; a newer one was only just announced. */
export const NUDGE_MIN_AGE_MS = 3_600_000;
/** The follow-up goes out when the window opens within this long, or is already open. */
export const NUDGE_LEAD_MS = 2 * 3_600_000;

/**
 * Tickets still waiting for approval whose window is about to open (or is open) get one follow-up
 * to the same subscribed approvers. The delivery record makes it once per person per ticket, so
 * running every hour never repeats it. Best-effort: never fails the sweep.
 */
async function nudgeWaitingApprovals(now: Date, send?: SendEmail): Promise<number> {
  let nudged = 0;
  try {
    const waiting = await prisma.v19ChangeTicket.findMany({
      where: { state: "awaiting_approval", closedAt: null, windowStart: { lte: new Date(now.getTime() + NUDGE_LEAD_MS) }, windowEnd: { gt: now }, createdAt: { lt: new Date(now.getTime() - NUDGE_MIN_AGE_MS) } },
      orderBy: { windowStart: "asc" }, take: 100,
    });
    for (const t of waiting) {
      const r = await emailTicketApprovalRequest(t, { soon: true, send });
      if (r.sent > 0) nudged += 1;
    }
  } catch {
    /* best-effort */
  }
  return nudged;
}

/* ---------- Overdue emergency reviews: one reminder each ---------- */

type SendEmail = (to: string, email: { subject: string; text: string; html: string }) => Promise<boolean>;

const resendSend: SendEmail = async (to, email) => {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return false;
  const result = await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: email.subject, text: email.text, html: email.html }, resendSendOptions());
  return !result.error;
};

function appOrigin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

/** Who could write the review: the environment's approver group, otherwise owners and admins. */
async function possibleReviewers(organizationId: string, environmentId: string): Promise<string[]> {
  const env = await prisma.environment.findFirst({ where: { organizationId, id: environmentId }, select: { approverGroupId: true } });
  if (env?.approverGroupId) {
    const group = await prisma.approverGroup.findFirst({ where: { organizationId, id: env.approverGroupId }, select: { memberUserIds: true } });
    return group?.memberUserIds ?? [];
  }
  const admins = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } }, select: { userId: true }, take: 20 });
  return admins.map((m) => m.userId);
}

/**
 * Emails the requester and everyone who could write it, once, when an emergency's review is past
 * due. The audit event `change_ticket.review_reminded` is the record that it was sent, so a later
 * hour never sends it again. Best-effort: a missing table or mail outage never fails the sweep.
 */
async function remindOverdueReviews(now: Date, send: SendEmail): Promise<number> {
  let reminded = 0;
  try {
    const since = new Date(now.getTime() - 30 * DAY);
    const tickets = await prisma.v19ChangeTicket.findMany({ where: { changeType: "emergency", windowStart: { gte: since, lt: now } }, orderBy: { windowStart: "asc" }, take: 200 });
    const owing = tickets.filter((t) => !parseReview(t.review));
    if (!owing.length) return 0;
    const sent = await prisma.auditEvent.findMany({ where: { kind: "change_ticket.review_reminded", subjectId: { in: owing.map((t) => t.id) } }, select: { subjectId: true } });
    const already = new Set(sent.map((e) => e.subjectId));
    const byOrg = new Map<string, typeof owing>();
    for (const t of owing) if (!already.has(t.id)) byOrg.set(t.organizationId, [...(byOrg.get(t.organizationId) ?? []), t]);
    for (const [organizationId, list] of byOrg) {
      // A workspace whose deploy facts can't be read is reminded next hour; the others still are.
      const facts = await deployFacts(organizationId, list).catch(() => null);
      if (!facts) continue;
      for (const t of list) {
        // One ticket whose reviewers or emails can't be read never stops the others.
        try {
          const deployed = deployedAt(ticketProgress(t, facts.get(t.number) ?? [], now, parseClosure(t.closure)));
          if (!deployed || !reviewOverdue({ changeType: t.changeType, review: null, deployedAt: deployed }, now)) continue;
          const reviewers = (await possibleReviewers(organizationId, t.environmentId)).filter((id) => id !== t.requestedBy);
          const users = await prisma.user.findMany({ where: { id: { in: [t.requestedBy, ...reviewers] }, emailVerifiedAt: { not: null } }, select: { id: true, email: true } });
          const key = ticketKey(t.number);
          const url = `${appOrigin()}/control/tickets`;
          // Record first, send second: if the record can't be written, nothing is sent, so a broken
          // audit write can never turn into an email every hour.
          const recorded = await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "change_ticket.review_reminded", subjectKind: "change_ticket", subjectId: t.id, summary: `Review of emergency ${key} "${t.title}" is overdue; emailing ${users.length} ${users.length === 1 ? "person" : "people"} (the requester and who can write it).`, actorUserId: "system" }).catch(() => false);
          if (!recorded) continue;
          for (const u of users) {
            await send(u.email, overdueReviewEmail({ key, title: t.title, reason: t.emergencyReason, dueAt: reviewDueAt(deployed), forRequester: u.id === t.requestedBy, url })).catch(() => false);
          }
          reminded += 1;
        } catch (err) {
          console.error("[v19-change-tickets] could not remind about ticket", t.id, err instanceof Error ? err.message : "error");
        }
      }
    }
  } catch {
    /* best-effort: before the round 3 migration there are no emergency tickets */
  }
  return reminded;
}

/* ------------------------------------------------------------------------------------------------
 * Pipelines (/api/v1/v19-change-tickets). The key acts as its owner, so the ticket is theirs: they
 * can't approve it, and an approver can't deploy with it. Same handlers and rules as the apps.
 * ---------------------------------------------------------------------------------------------- */

type ApiRow = { id: string; number: number; title: string; environmentId: string; environmentSlug: string; state: string; risk: string; riskReasons: unknown; changeType: string; requiredApprovals: number; approvals: unknown; windowStart: Date; windowEnd: Date; requestedBy: string; closure: unknown; createdAt: Date };

async function apiViews(c: TicketCaller, rows: ApiRow[], now: Date) {
  const facts = await deployFacts(c.organizationId, rows);
  return rows.map((t) => {
    const progress = ticketProgress(t, facts.get(t.number) ?? [], now, parseClosure(t.closure));
    const approvals = parseApprovals(t.approvals).length;
    const key = ticketKey(t.number);
    return {
      id: t.id, key, title: t.title, environment: t.environmentSlug, state: t.state, phase: progress.phase,
      risk: t.risk, riskReasons: Array.isArray(t.riskReasons) ? t.riskReasons : [], changeType: parseChangeType(t.changeType),
      requiredApprovals: t.requiredApprovals, approvals, windowStart: t.windowStart.toISOString(), windowEnd: t.windowEnd.toISOString(),
      yours: t.requestedBy === c.userId,
      ...(progress.phase === "closed" ? { closure: closureJson(progress.closure) } : {}),
      standing: ticketStanding({ key, approvals, requiredApprovals: t.requiredApprovals, windowStart: t.windowStart, windowEnd: t.windowEnd }, progress.phase, now),
      url: `${appOrigin()}/control/tickets?ticket=${key}`,
    };
  });
}

/** GET ?key=V19-12: one ticket, whoever raised it (any member may read tickets). */
export async function apiReadTicket(c: TicketCaller, number: number): Promise<TicketHttpOut> {
  try {
    const t = await prisma.v19ChangeTicket.findFirst({ where: { organizationId: c.organizationId, number } });
    if (!t) return fail(404, "ticket_not_found");
    return done({ ticket: (await apiViews(c, [t], new Date()))[0] });
  } catch (err) { return unavailable(err); }
}

/** GET ?environment=production: the key owner's own tickets there that haven't closed, newest first. */
export async function apiListTickets(c: TicketCaller, environmentSlug: string): Promise<TicketHttpOut> {
  try {
    const now = new Date();
    const env = await prisma.environment.findFirst({ where: { organizationId: c.organizationId, slug: environmentSlug }, select: { id: true } });
    if (!env) return fail(404, "environment_not_found");
    const rows = await prisma.v19ChangeTicket.findMany({ where: { organizationId: c.organizationId, environmentId: env.id, requestedBy: c.userId, state: { in: ["awaiting_approval", "approved"] }, closedAt: null, windowEnd: { gt: new Date(now.getTime() - 2 * DAY) } }, orderBy: { createdAt: "desc" }, take: 20 });
    return done({ tickets: await apiViews(c, rows, now) });
  } catch (err) { return unavailable(err); }
}

/**
 * POST: raise a ticket as the key's owner. Raising again with the same title on that environment
 * while the owner's ticket is still open returns it (`reused`), so a retried step never raises two.
 */
export async function apiRaiseTicket(c: TicketCaller, r: ApiTicketRequest): Promise<TicketHttpOut> {
  try {
    const now = new Date();
    const env = await prisma.environment.findFirst({ where: { organizationId: c.organizationId, slug: r.environment }, select: { id: true } });
    if (!env) return fail(404, "environment_not_found");
    const existing = await prisma.v19ChangeTicket.findFirst({ where: { organizationId: c.organizationId, environmentId: env.id, requestedBy: c.userId, title: r.title, state: { in: ["awaiting_approval", "approved"] }, closedAt: null, windowEnd: { gt: now } }, orderBy: { createdAt: "desc" } });
    if (existing) return done({ ticket: (await apiViews(c, [existing], now))[0], reused: true });
    let start = r.start === "now" ? now : r.start === "next" ? null : r.start;
    if (r.start === "next") {
      const slots = await suggestSlots(c, { environmentId: env.id, minutes: String(r.minutes), days: "14" });
      const first = slots.status === 200 ? ((slots.body.data as { slots?: Array<{ start: string }> }).slots ?? [])[0] : undefined;
      if (slots.status !== 200) return slots;
      if (!first) return fail(409, "no_free_slot");
      start = new Date(first.start);
    }
    const windowStart = start as Date;
    const created = await createTicket(c, {
      title: r.title, environmentId: env.id, windowStart: windowStart.toISOString(), windowEnd: new Date(windowStart.getTime() + r.minutes * 60_000).toISOString(),
      summary: r.summary, repositoryFullName: r.repositoryFullName, commitSha: r.commitSha, rollbackPlan: r.rollbackPlan, testPlan: r.testPlan,
      changeType: r.changeType, standardChangeId: r.standardChangeId ?? undefined, emergencyReason: r.emergencyReason ?? undefined,
    });
    if (created.status !== 200) return created;
    const made = created.body.data as { id: string; standardMisfit?: string[]; conflicts?: unknown };
    const row = await prisma.v19ChangeTicket.findFirst({ where: { id: made.id, organizationId: c.organizationId } });
    if (!row) return fail(503, "change_tickets_unavailable");
    return { status: 201, body: { ok: true, data: { ticket: (await apiViews(c, [row], now))[0], reused: false, standardMisfit: made.standardMisfit ?? [], conflicts: made.conflicts } } };
  } catch (err) { return unavailable(err); }
}

/** DELETE ?key=V19-12: withdraw the key owner's own ticket before it closes. A key never withdraws anyone else's. */
export async function apiWithdrawTicket(c: TicketCaller, number: number, note: string | null): Promise<TicketHttpOut> {
  try {
    const t = await prisma.v19ChangeTicket.findFirst({ where: { organizationId: c.organizationId, number }, select: { id: true, requestedBy: true } });
    if (!t) return fail(404, "ticket_not_found");
    if (t.requestedBy !== c.userId) return fail(403, "cannot_cancel");
    return await decide({ ...c, isAdmin: false }, { id: t.id, action: "cancel", note });
  } catch (err) { return unavailable(err); }
}
