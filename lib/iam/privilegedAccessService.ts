/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
/**
 * Just-in-time privileged access: the I/O boundary around lib/iam/privilegedAccess.ts.
 *
 * Every decision about who may manage this (approve, deny, review, change the policy) uses the person's
 * MEMBERSHIP role, never an elevated one, so an elevation can't be used to approve more elevations.
 * Audit rows and webhooks are best-effort and never block the change itself.
 */
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  BREAK_GLASS_MAX_MINUTES, DEFAULT_POLICY, checkDecision, decideElevationRequest, effectiveRole, effectiveStatus, minutesLeft, needsReview, normalizePolicy,
  type ElevationRequestInput, type GrantStatus, type PrivilegedAccessPolicyView,
} from "./privilegedAccess";

type Db = any; // the generated Prisma client (or a test double with the same calls)
type Dispatch = (input: { organizationId: string; eventKind: "access.elevation_requested" | "access.elevation_activated" | "access.break_glass"; data: Record<string, unknown> }) => Promise<unknown>;

export interface GrantView {
  id: string; userId: string; userLabel: string; role: string; reason: string; ticket: string | null; minutes: number; status: GrantStatus; breakGlass: boolean;
  requestedAt: string; decidedByUserId: string | null; decidedAt: string | null; decisionNote: string | null; activatedAt: string | null; expiresAt: string | null;
  minutesLeft: number; endedAt: string | null; endReason: string | null; reviewedByUserId: string | null; reviewedAt: string | null; reviewNote: string | null; needsReview: boolean;
}

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number };
const fail = (error: string, status: number) => ({ ok: false as const, error, status });

const GRANT_SELECT = {
  id: true, userId: true, role: true, reason: true, ticket: true, durationMinutes: true, status: true, breakGlass: true, requestedAt: true, decidedByUserId: true, decidedAt: true,
  decisionNote: true, activatedAt: true, expiresAt: true, endedAt: true, endReason: true, reviewedByUserId: true, reviewedAt: true, reviewNote: true,
} as const;

function cleanNote(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, 500) : null;
}

export function createPrivilegedAccessService(db: Db, dispatch: Dispatch | null, clock: () => Date = () => new Date()) {
  const audit = (organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string, detailJson: Record<string, unknown>, outcome = "ok") =>
    appendAuditEvent(db as AuditEventRepo, { organizationId, kind, subjectKind: "privileged_access", subjectId, summary, actorUserId, outcome, detailJson }).catch(() => false);
  const fire: Dispatch = async (input) => { if (!dispatch) return; try { await dispatch(input); } catch { /* best-effort */ } };

  async function memberRole(organizationId: string, userId: string): Promise<string | null> {
    const m = await db.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, acceptedAt: true } });
    return m?.acceptedAt && m.role ? String(m.role) : null;
  }

  async function getPolicy(organizationId: string): Promise<PrivilegedAccessPolicyView> {
    const row = await db.privilegedAccessPolicy.findUnique({ where: { organizationId } });
    if (!row) return { ...DEFAULT_POLICY };
    const n = normalizePolicy({ enabled: row.enabled, maxMinutes: row.maxMinutes, allowedRoles: row.allowedRoles, breakGlass: row.breakGlass, requireTicket: row.requireTicket });
    return n.ok ? n.policy : { ...DEFAULT_POLICY };
  }

  async function labels(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const users = await db.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, email: true, name: true } }).catch(() => []);
    return new Map((users as Array<{ id: string; email: string | null; name: string | null }>).map((u) => [u.id, u.email ?? u.name ?? u.id]));
  }

  function view(g: any, label: string, now: Date): GrantView {
    const status = effectiveStatus(g, now);
    return {
      id: g.id, userId: g.userId, userLabel: label, role: g.role, reason: g.reason, ticket: g.ticket ?? null, minutes: g.durationMinutes, status, breakGlass: g.breakGlass,
      requestedAt: g.requestedAt.toISOString(), decidedByUserId: g.decidedByUserId ?? null, decidedAt: g.decidedAt?.toISOString() ?? null, decisionNote: g.decisionNote ?? null,
      activatedAt: g.activatedAt?.toISOString() ?? null, expiresAt: g.expiresAt?.toISOString() ?? null, minutesLeft: status === "active" ? minutesLeft(g.expiresAt, now) : 0,
      endedAt: g.endedAt?.toISOString() ?? null, endReason: g.endReason ?? null, reviewedByUserId: g.reviewedByUserId ?? null, reviewedAt: g.reviewedAt?.toISOString() ?? null,
      reviewNote: g.reviewNote ?? null, needsReview: needsReview({ breakGlass: g.breakGlass, status, reviewedAt: g.reviewedAt ?? null }),
    };
  }

  async function loadGrant(organizationId: string, grantId: string) {
    return db.privilegedAccessGrant.findFirst({ where: { id: grantId, organizationId }, select: GRANT_SELECT });
  }

  return {
    getPolicy,

    async setPolicy(organizationId: string, actorUserId: string, input: Partial<PrivilegedAccessPolicyView>): Promise<ServiceResult<PrivilegedAccessPolicyView>> {
      const role = await memberRole(organizationId, actorUserId);
      if (role !== "owner" && role !== "admin") return fail("workspace_admin_required", 403);
      const n = normalizePolicy(input);
      if (!n.ok) return fail(n.error, 400);
      const before = await getPolicy(organizationId);
      const data = { ...n.policy, updatedByUserId: actorUserId };
      await db.privilegedAccessPolicy.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
      await audit(organizationId, "privileged_access.policy_updated", organizationId, `Time-limited access ${n.policy.enabled ? "on" : "off"}: up to ${n.policy.maxMinutes} minutes, roles ${n.policy.allowedRoles.join(", ")}${n.policy.breakGlass ? ", break-glass allowed" : ""}${n.policy.requireTicket ? ", ticket required" : ""}`, actorUserId, { before, after: n.policy });
      return { ok: true, value: n.policy };
    },

    async list(organizationId: string, options: { userId?: string; limit?: number } = {}): Promise<GrantView[]> {
      const now = clock();
      const rows = await db.privilegedAccessGrant.findMany({ where: { organizationId, ...(options.userId ? { userId: options.userId } : {}) }, orderBy: { requestedAt: "desc" }, take: Math.min(500, Math.max(1, options.limit ?? 200)), select: GRANT_SELECT });
      const byId = await labels(rows.map((r: any) => r.userId));
      return rows.map((r: any) => view(r, byId.get(r.userId) ?? r.userId, now));
    },

    async request(organizationId: string, userId: string, input: ElevationRequestInput): Promise<ServiceResult<GrantView>> {
      const now = clock();
      const base = await memberRole(organizationId, userId);
      if (!base) return fail("membership_required", 403);
      const policy = await getPolicy(organizationId);
      const d = decideElevationRequest(policy, base, input);
      if (!d.ok) return fail(d.error, d.error === "privileged_access_disabled" || d.error === "break_glass_disabled" ? 403 : 400);
      const open = await db.privilegedAccessGrant.findMany({ where: { organizationId, userId, status: { in: ["pending", "active"] } }, select: { status: true, requestedAt: true, expiresAt: true } });
      if (open.some((g: any) => { const s = effectiveStatus(g, now); return s === "pending" || s === "active"; })) return fail("request_already_open", 409);
      const expiresAt = d.breakGlass ? new Date(now.getTime() + Math.min(d.minutes, BREAK_GLASS_MAX_MINUTES) * 60_000) : null;
      const row = await db.privilegedAccessGrant.create({
        data: { organizationId, userId, role: d.role, reason: d.reason, ticket: d.ticket, durationMinutes: d.minutes, breakGlass: d.breakGlass, requestedAt: now, status: d.breakGlass ? "active" : "pending", ...(d.breakGlass ? { activatedAt: now, expiresAt } : {}) },
        select: GRANT_SELECT,
      });
      if (d.breakGlass) {
        await audit(organizationId, "privileged_access.break_glass", row.id, `Break-glass ${d.role} access for ${d.minutes} minutes: ${d.reason}`, userId, { role: d.role, minutes: d.minutes, ticket: d.ticket, expiresAt: expiresAt!.toISOString(), fromRole: base });
        await fire({ organizationId, eventKind: "access.break_glass", data: { grantId: row.id, userId, role: d.role, expiresAt: expiresAt!.toISOString(), reason: d.reason } });
      } else {
        await audit(organizationId, "privileged_access.requested", row.id, `Asked for ${d.role} access for ${d.minutes} minutes: ${d.reason}`, userId, { role: d.role, minutes: d.minutes, ticket: d.ticket, fromRole: base });
        await fire({ organizationId, eventKind: "access.elevation_requested", data: { grantId: row.id, userId, role: d.role, minutes: d.minutes, reason: d.reason, ticket: d.ticket } });
      }
      const byId = await labels([userId]);
      return { ok: true, value: view(row, byId.get(userId) ?? userId, now) };
    },

    async decide(organizationId: string, grantId: string, approverUserId: string, input: { approve: boolean; minutes?: number; note?: unknown }): Promise<ServiceResult<GrantView>> {
      const now = clock();
      const g = await loadGrant(organizationId, grantId);
      if (!g) return fail("grant_not_found", 404);
      const approverRole = await memberRole(organizationId, approverUserId);
      const policy = await getPolicy(organizationId);
      const check = checkDecision(g, { userId: approverUserId, role: approverRole }, now, policy, input.approve ? input.minutes : undefined);
      if (!check.ok) return fail(check.error, check.error === "not_pending" ? 409 : check.error === "invalid_duration" ? 400 : 403);
      const note = cleanNote(input.note);
      const minutes = input.approve ? (input.minutes ?? Math.min(g.durationMinutes, policy.maxMinutes)) : g.durationMinutes;
      const expiresAt = input.approve ? new Date(now.getTime() + minutes * 60_000) : null;
      // Only the first decision wins: the update applies only while the row is still pending.
      const updated = await db.privilegedAccessGrant.updateMany({
        where: { id: grantId, organizationId, status: "pending" },
        data: input.approve
          ? { status: "active", decidedByUserId: approverUserId, decidedAt: now, decisionNote: note, activatedAt: now, expiresAt, durationMinutes: minutes }
          : { status: "denied", decidedByUserId: approverUserId, decidedAt: now, decisionNote: note },
      });
      if (!updated?.count) return fail("not_pending", 409);
      const after = await loadGrant(organizationId, grantId);
      if (input.approve) {
        await audit(organizationId, "privileged_access.approved", grantId, `Approved ${g.role} access for ${minutes} minutes${note ? `: ${note}` : ""}`, approverUserId, { userId: g.userId, role: g.role, minutes, expiresAt: expiresAt!.toISOString() });
        await fire({ organizationId, eventKind: "access.elevation_activated", data: { grantId, userId: g.userId, role: g.role, expiresAt: expiresAt!.toISOString(), approvedByUserId: approverUserId } });
      } else {
        await audit(organizationId, "privileged_access.denied", grantId, `Denied ${g.role} access${note ? `: ${note}` : ""}`, approverUserId, { userId: g.userId, role: g.role });
      }
      const byId = await labels([g.userId]);
      return { ok: true, value: view(after ?? g, byId.get(g.userId) ?? g.userId, now) };
    },

    async cancel(organizationId: string, grantId: string, userId: string): Promise<ServiceResult<null>> {
      const now = clock();
      const g = await loadGrant(organizationId, grantId);
      if (!g || g.userId !== userId) return fail("grant_not_found", 404);
      if (effectiveStatus(g, now) !== "pending") return fail("not_pending", 409);
      const r = await db.privilegedAccessGrant.updateMany({ where: { id: grantId, organizationId, status: "pending" }, data: { status: "cancelled", endedAt: now, endedByUserId: userId, endReason: "cancelled" } });
      if (!r?.count) return fail("not_pending", 409);
      await audit(organizationId, "privileged_access.cancelled", grantId, `Cancelled a request for ${g.role} access`, userId, { role: g.role });
      return { ok: true, value: null };
    },

    /** Ends active access early: the person themselves, or an owner/admin. */
    async revoke(organizationId: string, grantId: string, actorUserId: string, noteInput?: unknown): Promise<ServiceResult<null>> {
      const now = clock();
      const g = await loadGrant(organizationId, grantId);
      if (!g) return fail("grant_not_found", 404);
      if (g.userId !== actorUserId) {
        const role = await memberRole(organizationId, actorUserId);
        if (role !== "owner" && role !== "admin") return fail("workspace_admin_required", 403);
      }
      if (effectiveStatus(g, now) !== "active") return fail("not_active", 409);
      const note = cleanNote(noteInput);
      const r = await db.privilegedAccessGrant.updateMany({ where: { id: grantId, organizationId, status: "active" }, data: { status: "revoked", endedAt: now, endedByUserId: actorUserId, endReason: note ?? (g.userId === actorUserId ? "ended early" : "revoked") } });
      if (!r?.count) return fail("not_active", 409);
      await audit(organizationId, "privileged_access.revoked", grantId, g.userId === actorUserId ? `Ended ${g.role} access early` : `Revoked ${g.role} access${note ? `: ${note}` : ""}`, actorUserId, { userId: g.userId, role: g.role });
      return { ok: true, value: null };
    },

    /** Records the after-the-fact review of a break-glass grant. Never the person who used it. */
    async review(organizationId: string, grantId: string, reviewerUserId: string, noteInput: unknown): Promise<ServiceResult<null>> {
      const now = clock();
      const g = await loadGrant(organizationId, grantId);
      if (!g) return fail("grant_not_found", 404);
      const role = await memberRole(organizationId, reviewerUserId);
      if (role !== "owner" && role !== "admin") return fail("workspace_admin_required", 403);
      if (g.userId === reviewerUserId) return fail("self_approval_refused", 403);
      if (!needsReview({ breakGlass: g.breakGlass, status: effectiveStatus(g, now), reviewedAt: g.reviewedAt })) return fail("not_reviewable", 409);
      const note = cleanNote(noteInput);
      if (!note || note.length < 5) return fail("reason_required", 400);
      const r = await db.privilegedAccessGrant.updateMany({ where: { id: grantId, organizationId, reviewedAt: null }, data: { reviewedByUserId: reviewerUserId, reviewedAt: now, reviewNote: note } });
      if (!r?.count) return fail("not_reviewable", 409);
      await audit(organizationId, "privileged_access.reviewed", grantId, `Reviewed break-glass ${g.role} access: ${note}`, reviewerUserId, { userId: g.userId, role: g.role });
      return { ok: true, value: null };
    },
  };
}

/**
 * The role a person acts with in an interactive session: an active, unexpired grant's role when it is
 * higher than their membership role, otherwise the membership role. Any lookup failure means no elevation.
 */
export async function readElevatedRole(db: Db, organizationId: string, userId: string, baseRole: string, now = new Date()): Promise<string> {
  try {
    const grant = await db.privilegedAccessGrant.findFirst({
      where: { organizationId, userId, status: "active", expiresAt: { gt: now } },
      orderBy: { activatedAt: "desc" },
      select: { status: true, role: true, requestedAt: true, expiresAt: true },
    });
    return effectiveRole(baseRole, grant ?? null, now) ?? baseRole;
  } catch {
    return baseRole;
  }
}
