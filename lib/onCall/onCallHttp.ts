/**
 * V19 On-call HTTP handlers shared by the cockpit (/api/control/on-call) and the desktop app
 * (/api/desktop/on-call). Any member reads and acknowledges pages sent to them; only owners and
 * admins change schedules, overrides and escalation policies. Every change is audited.
 */
import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  MAX_POLICIES, MAX_SCHEDULES, isId, onCallAt, parseSteps, upcomingShifts, validateOverride, validatePolicy, validateSchedule,
} from "./onCallKernel";
import { acknowledgePage, describeIncidentCause, onCallPagingEnabled } from "./onCallServer";

export interface OnCallCaller { organizationId: string; userId: string; isAdmin: boolean }
export interface OnCallHttpOut { status: number; body: Record<string, unknown> }

const fail = (status: number, error: string): OnCallHttpOut => ({ status, body: { ok: false, error } });
const done = (data: Record<string, unknown> = {}): OnCallHttpOut => ({ status: 200, body: { ok: true, data } });

function isMissingTable(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "P2021" || code === "P2022" || /does not exist/i.test(String((err as Error | null)?.message ?? ""));
}

const audit = (c: OnCallCaller, kind: string, subjectKind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: c.organizationId, kind, subjectKind, subjectId, summary, actorUserId: c.userId }).catch(() => undefined);

async function members(organizationId: string) {
  const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true }, take: 500 });
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true, email: true } });
  return users.map((u) => ({ id: u.id, name: u.name || u.email.split("@")[0], email: u.email })).sort((a, b) => a.name.localeCompare(b.name));
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export async function readOnCall(c: OnCallCaller, opts: { pageLimit?: number } = {}): Promise<OnCallHttpOut> {
  try {
    const now = new Date();
    const [people, schedules, overrides, policies, pages] = await Promise.all([
      members(c.organizationId),
      prisma.onCallSchedule.findMany({ where: { organizationId: c.organizationId }, orderBy: { createdAt: "asc" }, take: MAX_SCHEDULES }),
      prisma.onCallOverride.findMany({ where: { organizationId: c.organizationId, endsAt: { gt: now } }, orderBy: { startsAt: "asc" }, take: 200 }),
      prisma.onCallEscalationPolicy.findMany({ where: { organizationId: c.organizationId }, orderBy: { createdAt: "asc" }, take: MAX_POLICIES }),
      prisma.onCallPage.findMany({ where: { organizationId: c.organizationId }, orderBy: { triggeredAt: "desc" }, take: Math.min(opts.pageLimit ?? 30, 50) }),
    ]);
    const [incidents, events] = await Promise.all([
      prisma.deploymentIncident.findMany({ where: { organizationId: c.organizationId, id: { in: pages.map((p) => p.incidentId) } }, select: { id: true, title: true, severity: true, status: true, summary: true, releaseId: true, externalUrl: true } }),
      prisma.onCallPageEvent.findMany({ where: { organizationId: c.organizationId, pageId: { in: pages.map((p) => p.id) } }, orderBy: { createdAt: "asc" }, take: 600 }),
    ]);
    const incidentById = new Map(incidents.map((i) => [i.id, i]));
    const causes = new Map<string, Awaited<ReturnType<typeof describeIncidentCause>>>();
    for (const incident of incidents) causes.set(incident.id, await describeIncidentCause(c.organizationId, incident.releaseId).catch(() => null));
    const pageRows = pages.map((p) => {
      const incident = incidentById.get(p.incidentId);
      return {
        id: p.id, status: p.status, stepIndex: p.stepIndex, triggeredAt: iso(p.triggeredAt), nextEscalationAt: iso(p.nextEscalationAt),
        currentUserIds: p.currentUserIds, notifiedUserIds: p.notifiedUserIds,
        acknowledgedByUserId: p.acknowledgedByUserId, acknowledgedAt: iso(p.acknowledgedAt), resolvedAt: iso(p.resolvedAt),
        incident: incident ? { id: incident.id, title: incident.title, severity: incident.severity, status: incident.status, summary: incident.summary, externalUrl: incident.externalUrl } : null,
        cause: causes.get(p.incidentId) ?? null,
        events: events.filter((e) => e.pageId === p.id).map((e) => ({ kind: e.kind, userIds: e.userIds, channel: e.channel, detail: e.detail, at: iso(e.createdAt) })),
        canAcknowledge: p.status === "triggered" && (c.isAdmin || p.notifiedUserIds.includes(c.userId)),
      };
    });
    return done({
        canManage: c.isAdmin, me: c.userId, pagingEnabled: onCallPagingEnabled(), now: now.toISOString(), members: people,
        schedules: schedules.map((s) => {
          const own = overrides.filter((o) => o.scheduleId === s.id);
          const current = onCallAt(s, own, now);
          return {
            id: s.id, name: s.name, timeZone: s.timeZone, rotationStartAt: iso(s.rotationStartAt), shiftHours: s.shiftHours, participantUserIds: s.participantUserIds,
            now: { userId: current.userId, source: current.source, from: iso(current.from), until: iso(current.until) },
            next: upcomingShifts(s, now, 4).map((shift) => ({ userId: shift.userId, from: iso(shift.from), until: iso(shift.until) })),
            overrides: own.map((o) => ({ id: o.id, userId: o.userId, startsAt: iso(o.startsAt), endsAt: iso(o.endsAt) })),
          };
        }),
        policies: policies.map((p) => ({ id: p.id, name: p.name, severities: p.severities, repeatTimes: p.repeatTimes, steps: (() => { const s = parseSteps(p.stepsJson); return s.ok ? s.value : []; })() })),
        pages: pageRows,
        myPages: pageRows.filter((p) => p.status === "triggered" && p.currentUserIds.includes(c.userId)),
    });
  } catch (err) {
    return fail(503, isMissingTable(err) ? "migration_pending" : "on_call_unavailable");
  }
}

type Body = Record<string, unknown> | null;

/** Acknowledge only (the desktop app and anyone who isn't an owner or admin). */
export async function acknowledgeOnCallPage(c: OnCallCaller, body: Body, via: "cockpit" | "desktop"): Promise<OnCallHttpOut> {
  if (!isId(body?.pageId)) return fail(400, "invalid_payload");
  try {
    const result = await acknowledgePage({ organizationId: c.organizationId, pageId: body.pageId, userId: c.userId, isAdmin: c.isAdmin, via });
    if (!result.ok) return fail(result.error === "page_not_found" ? 404 : result.error === "page_not_yours" ? 403 : 409, result.error);
    return done();
  } catch (err) {
    return fail(503, isMissingTable(err) ? "migration_pending" : "on_call_unavailable");
  }
}

export async function changeOnCall(c: OnCallCaller, body: Body): Promise<OnCallHttpOut> {
  const action = body?.action;
  if (action === "acknowledge") return acknowledgeOnCallPage(c, body, "cockpit");
  if (!c.isAdmin) return fail(403, "workspace_admin_required");
  const org = c.organizationId;
  try {
    const memberIds = new Set((await prisma.orgMembership.findMany({ where: { organizationId: org, acceptedAt: { not: null } }, select: { userId: true }, take: 2000 })).map((m) => m.userId));
    if (action === "save_schedule") {
      const v = validateSchedule(body, memberIds);
      if (!v.ok) return fail(400, v.error);
      if (isId(body?.id)) {
        const updated = await prisma.onCallSchedule.updateMany({ where: { id: body.id, organizationId: org }, data: v.value });
        if (updated.count !== 1) return fail(404, "not_found");
        await audit(c, "on_call.schedule_updated", "on_call_schedule", body.id, `Updated on-call schedule "${v.value.name}"`);
        return done({ id: body.id });
      }
      if ((await prisma.onCallSchedule.count({ where: { organizationId: org } })) >= MAX_SCHEDULES) return fail(409, "limit_reached");
      const row = await prisma.onCallSchedule.create({ data: { ...v.value, organizationId: org, createdByUserId: c.userId } });
      await audit(c, "on_call.schedule_created", "on_call_schedule", row.id, `Created on-call schedule "${v.value.name}" with ${v.value.participantUserIds.length} people`);
      return done({ id: row.id });
    }
    if (action === "delete_schedule") {
      if (!isId(body?.id)) return fail(400, "invalid_payload");
      const policies = await prisma.onCallEscalationPolicy.findMany({ where: { organizationId: org }, select: { stepsJson: true } });
      if (policies.some((p) => { const s = parseSteps(p.stepsJson); return s.ok && s.value.some((step) => step.target.kind === "schedule" && step.target.id === body.id); })) return fail(409, "schedule_in_use");
      const removed = await prisma.onCallSchedule.deleteMany({ where: { id: body.id, organizationId: org } });
      if (removed.count !== 1) return fail(404, "not_found");
      await prisma.onCallOverride.deleteMany({ where: { scheduleId: body.id, organizationId: org } });
      await audit(c, "on_call.schedule_deleted", "on_call_schedule", body.id, "Deleted an on-call schedule");
      return done();
    }
    if (action === "add_override") {
      const v = validateOverride(body, memberIds, new Date());
      if (!v.ok) return fail(400, v.error);
      const schedule = await prisma.onCallSchedule.findFirst({ where: { id: v.value.scheduleId, organizationId: org }, select: { name: true } });
      if (!schedule) return fail(404, "not_found");
      const row = await prisma.onCallOverride.create({ data: { ...v.value, organizationId: org, createdByUserId: c.userId } });
      await audit(c, "on_call.override_added", "on_call_schedule", v.value.scheduleId, `Added an override on "${schedule.name}" from ${v.value.startsAt.toISOString()} to ${v.value.endsAt.toISOString()}`);
      return done({ id: row.id });
    }
    if (action === "delete_override") {
      if (!isId(body?.id)) return fail(400, "invalid_payload");
      const removed = await prisma.onCallOverride.deleteMany({ where: { id: body.id, organizationId: org } });
      if (removed.count !== 1) return fail(404, "not_found");
      await audit(c, "on_call.override_removed", "on_call_override", body.id, "Removed an on-call override");
      return done();
    }
    if (action === "save_policy") {
      const scheduleIds = new Set((await prisma.onCallSchedule.findMany({ where: { organizationId: org }, select: { id: true } })).map((s) => s.id));
      const v = validatePolicy(body, { scheduleIds, memberIds });
      if (!v.ok) return fail(400, v.error);
      const data = { name: v.value.name, severities: v.value.severities, stepsJson: v.value.steps as unknown as object, repeatTimes: v.value.repeatTimes };
      if (isId(body?.id)) {
        const updated = await prisma.onCallEscalationPolicy.updateMany({ where: { id: body.id, organizationId: org }, data });
        if (updated.count !== 1) return fail(404, "not_found");
        await audit(c, "on_call.policy_updated", "on_call_policy", body.id, `Updated escalation policy "${v.value.name}"`);
        return done({ id: body.id });
      }
      if ((await prisma.onCallEscalationPolicy.count({ where: { organizationId: org } })) >= MAX_POLICIES) return fail(409, "limit_reached");
      const row = await prisma.onCallEscalationPolicy.create({ data: { ...data, organizationId: org, createdByUserId: c.userId } });
      await audit(c, "on_call.policy_created", "on_call_policy", row.id, `Created escalation policy "${v.value.name}" for ${v.value.severities.join(", ")} incidents`);
      return done({ id: row.id });
    }
    if (action === "delete_policy") {
      if (!isId(body?.id)) return fail(400, "invalid_payload");
      const removed = await prisma.onCallEscalationPolicy.deleteMany({ where: { id: body.id, organizationId: org } });
      if (removed.count !== 1) return fail(404, "not_found");
      // Pages still running under it stop escalating; they stay open until acknowledged or the incident closes.
      await prisma.onCallPage.updateMany({ where: { organizationId: org, policyId: body.id, status: "triggered" }, data: { nextEscalationAt: null } });
      await audit(c, "on_call.policy_deleted", "on_call_policy", body.id, "Deleted an escalation policy");
      return done();
    }
    return fail(400, "invalid_payload");
  } catch (err) {
    return fail(503, isMissingTable(err) ? "migration_pending" : "on_call_unavailable");
  }
}
