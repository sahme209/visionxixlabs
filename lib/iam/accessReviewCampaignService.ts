/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
/**
 * Access review campaigns: the I/O boundary around lib/iam/accessReviewCampaign.ts.
 *
 * Reviewer authority always comes from the MEMBERSHIP role, never a time-limited elevation. Completing a
 * campaign applies revocations and role changes in one transaction that re-checks the workspace keeps an
 * owner, then stores the report digest and V19's signature over it.
 */
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { AccessReviewExport } from "./accessReviewBuilder";
import {
  buildCertificationReport, campaignProgress, certificationDigest, checkCampaignInput, checkCompletion, checkItemDecision,
  type CampaignProgress, type CertificationReport, type ReportItem,
} from "./accessReviewCampaign";
import { SCHEDULER_ACTOR } from "./accessReviewSchedule";

type Db = any; // the generated Prisma client (or a test double with the same calls)
export type Signer = (input: { organizationId: string; campaignId: string; digest: string; now: Date }) => Promise<{ jws: string; keyId: string } | null>;
type Snapshot = (organizationId: string, now: Date, unusedDays: number) => Promise<AccessReviewExport & { truncated: boolean }>;
type Dispatch = (input: { organizationId: string; eventKind: "access.review_completed" | "access.review_started"; data: Record<string, unknown> }) => Promise<unknown>;

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number };
const fail = (error: string, status: number) => ({ ok: false as const, error, status });

export interface CampaignSummary {
  id: string; name: string; status: string; dueAt: string | null; overdue: boolean; unusedDays: number; createdAt: string; createdByUserId: string;
  completedAt: string | null; completedByUserId: string | null; digest: string | null; signed: boolean; scheduled: boolean; progress: CampaignProgress;
}
export interface CampaignItemView {
  id: string; userId: string; userLabel: string; role: string; customRoleId: string | null; grantedAt: string | null; lastActivityAt: string | null;
  recommendation: string; reason: string; decision: string; newRole: string | null; decidedByUserId: string | null; decidedAt: string | null; note: string | null; applyResult: string | null;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function createAccessReviewCampaignService(db: Db, deps: { snapshot: Snapshot; sign: Signer | null; dispatch: Dispatch | null; clock?: () => Date; onRemoved?: (organizationId: string, userIds: string[], actorUserId: string) => Promise<unknown> }) {
  const clock = deps.clock ?? (() => new Date());
  const audit = (organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string, detailJson: Record<string, unknown>) =>
    appendAuditEvent(db as AuditEventRepo, { organizationId, kind, subjectKind: "access_review", subjectId, summary, actorUserId, detailJson }).catch(() => false);

  async function memberRole(organizationId: string, userId: string): Promise<string | null> {
    const m = await db.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, acceptedAt: true } });
    return m?.acceptedAt && m.role ? String(m.role) : null;
  }

  function summarize(c: any, items: Array<{ decision: string }>, now: Date): CampaignSummary {
    return {
      id: c.id, name: c.name, status: c.status, dueAt: iso(c.dueAt), overdue: c.status === "open" && !!c.dueAt && c.dueAt.getTime() < now.getTime(), unusedDays: c.unusedDays,
      createdAt: c.createdAt.toISOString(), createdByUserId: c.createdByUserId, completedAt: iso(c.completedAt), completedByUserId: c.completedByUserId ?? null,
      digest: c.digest ?? null, signed: !!c.signature, scheduled: !!c.scheduleId, progress: campaignProgress(items),
    };
  }

  function itemView(i: any): CampaignItemView {
    return {
      id: i.id, userId: i.userId, userLabel: i.userLabel, role: i.role, customRoleId: i.customRoleId ?? null, grantedAt: iso(i.grantedAt), lastActivityAt: iso(i.lastActivityAt),
      recommendation: i.recommendation, reason: i.reason, decision: i.decision, newRole: i.newRole ?? null, decidedByUserId: i.decidedByUserId ?? null, decidedAt: iso(i.decidedAt),
      note: i.note ?? null, applyResult: i.applyResult ?? null,
    };
  }

  async function requireAdmin(organizationId: string, userId: string): Promise<string | null> {
    const role = await memberRole(organizationId, userId);
    return role === "owner" || role === "admin" ? role : null;
  }

  async function open(organizationId: string, actorUserId: string, check: { name: string; dueAt: Date | null; unusedDays: number }, now: Date, scheduleId: string | null): Promise<ServiceResult<CampaignSummary>> {
    if (await db.accessReviewCampaign.findFirst({ where: { organizationId, status: "open" }, select: { id: true } })) return fail("campaign_already_open", 409);
    const snap = await deps.snapshot(organizationId, now, check.unusedDays);
    const campaign = await db.$transaction(async (tx: Db) => {
      const c = await tx.accessReviewCampaign.create({ data: { organizationId, name: check.name, dueAt: check.dueAt, unusedDays: check.unusedDays, createdByUserId: actorUserId, createdAt: now, ...(scheduleId ? { scheduleId } : {}) } });
      // Everyone with a membership row, including outstanding invitations (revoking one withdraws it).
      const rows = snap.members.map((m) => ({
        campaignId: c.id, organizationId, userId: m.userId, userLabel: m.name ? `${m.name} <${m.email}>` : m.email, role: m.role, customRoleId: m.customRoleId,
        grantedAt: new Date(m.grantedAt), lastActivityAt: m.lastActivityAt ? new Date(m.lastActivityAt) : null, recommendation: m.recommendation, reason: m.reason,
      }));
      if (rows.length) await tx.accessReviewItem.createMany({ data: rows, skipDuplicates: true });
      return c;
    });
    await audit(organizationId, "access_review.started", campaign.id, `Started access review "${check.name}" for ${snap.members.length} member${snap.members.length === 1 ? "" : "s"}`, actorUserId, { members: snap.members.length, truncated: snap.truncated, dueAt: iso(check.dueAt), unusedDays: check.unusedDays, totals: snap.totals });
    if (deps.dispatch) { try { await deps.dispatch({ organizationId, eventKind: "access.review_started", data: { campaignId: campaign.id, name: check.name, dueAt: iso(check.dueAt), members: snap.members.length, scheduled: !!scheduleId } }); } catch { /* best-effort */ } }
    return { ok: true, value: summarize(campaign, snap.members.map(() => ({ decision: "pending" })), now) };
  }

  return {
    async list(organizationId: string, limit = 50): Promise<CampaignSummary[]> {
      const now = clock();
      const campaigns = await db.accessReviewCampaign.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: Math.min(200, Math.max(1, limit)) });
      if (!campaigns.length) return [];
      const items = await db.accessReviewItem.findMany({ where: { campaignId: { in: campaigns.map((c: any) => c.id) } }, select: { campaignId: true, decision: true } });
      return campaigns.map((c: any) => summarize(c, items.filter((i: any) => i.campaignId === c.id), now));
    },

    async get(organizationId: string, campaignId: string): Promise<ServiceResult<{ campaign: CampaignSummary; items: CampaignItemView[] }>> {
      const c = await db.accessReviewCampaign.findFirst({ where: { id: campaignId, organizationId } });
      if (!c) return fail("campaign_not_found", 404);
      const items = await db.accessReviewItem.findMany({ where: { campaignId }, orderBy: [{ decision: "asc" }, { userLabel: "asc" }] });
      return { ok: true, value: { campaign: summarize(c, items, clock()), items: items.map(itemView) } };
    },

    async create(organizationId: string, actorUserId: string, input: { name: unknown; dueAt?: unknown; unusedDays?: unknown }): Promise<ServiceResult<CampaignSummary>> {
      const now = clock();
      if (!(await requireAdmin(organizationId, actorUserId))) return fail("workspace_admin_required", 403);
      const check = checkCampaignInput(input, now);
      if (!check.ok) return fail(check.error, 400);
      return open(organizationId, actorUserId, check, now, null);
    },

    /**
     * Opens a review on behalf of a recurring schedule (no person starts it; the audit actor is the
     * scheduler). Same snapshot, rules and report as a review started by hand. Refuses with
     * campaign_already_open rather than stacking a second open review.
     */
    async openScheduled(organizationId: string, input: { name: string; dueAt: Date; unusedDays: number; scheduleId: string }): Promise<ServiceResult<CampaignSummary>> {
      const now = clock();
      const check = checkCampaignInput({ name: input.name, dueAt: input.dueAt.toISOString(), unusedDays: input.unusedDays }, now);
      if (!check.ok) return fail(check.error, 400);
      return open(organizationId, SCHEDULER_ACTOR, check, now, input.scheduleId);
    },

    async decide(organizationId: string, campaignId: string, itemId: string, actorUserId: string, input: { decision: unknown; newRole?: unknown; note?: unknown }): Promise<ServiceResult<CampaignItemView>> {
      const now = clock();
      const c = await db.accessReviewCampaign.findFirst({ where: { id: campaignId, organizationId }, select: { id: true, status: true } });
      if (!c) return fail("campaign_not_found", 404);
      const item = await db.accessReviewItem.findFirst({ where: { id: itemId, campaignId } });
      if (!item) return fail("item_not_found", 404);
      const role = await memberRole(organizationId, actorUserId);
      const check = checkItemDecision(c.status, item, { userId: actorUserId, role }, input);
      if (!check.ok) return fail(check.error, check.error === "campaign_not_open" ? 409 : check.error === "reviewer_not_admin" || check.error === "self_review_refused" || check.error === "owner_decision_requires_owner" ? 403 : 400);
      const updated = await db.accessReviewItem.update({ where: { id: itemId }, data: { decision: check.decision, newRole: check.newRole, note: check.note, decidedByUserId: actorUserId, decidedAt: now } });
      await audit(organizationId, "access_review.decided", campaignId, `${check.decision === "keep" ? "Kept" : check.decision === "revoke" ? "Marked for removal:" : `Marked for change to ${check.newRole}:`} ${item.userLabel}${check.decision === "keep" ? ` (${item.role})` : ""}${check.note ? ` — ${check.note}` : ""}`, actorUserId, { itemId, userId: item.userId, role: item.role, decision: check.decision, newRole: check.newRole, recommendation: item.recommendation });
      return { ok: true, value: itemView(updated) };
    },

    async cancel(organizationId: string, campaignId: string, actorUserId: string): Promise<ServiceResult<null>> {
      if (!(await requireAdmin(organizationId, actorUserId))) return fail("workspace_admin_required", 403);
      const r = await db.accessReviewCampaign.updateMany({ where: { id: campaignId, organizationId, status: "open" }, data: { status: "cancelled", completedAt: clock(), completedByUserId: actorUserId } });
      if (!r?.count) return fail("campaign_not_open", 409);
      await audit(organizationId, "access_review.cancelled", campaignId, "Cancelled an access review", actorUserId, {});
      return { ok: true, value: null };
    },

    /** Applies the decisions, then signs and stores the certification report. */
    async complete(organizationId: string, campaignId: string, actorUserId: string): Promise<ServiceResult<{ report: CertificationReport; digest: string; signature: { jws: string; keyId: string } | null }>> {
      const now = clock();
      const role = await memberRole(organizationId, actorUserId);
      const c = await db.accessReviewCampaign.findFirst({ where: { id: campaignId, organizationId } });
      if (!c) return fail("campaign_not_found", 404);
      let applied: any[];
      try {
        applied = await db.$transaction(async (tx: Db) => {
          const items = await tx.accessReviewItem.findMany({ where: { campaignId } });
          const owners = await tx.orgMembership.findMany({ where: { organizationId, role: "owner", acceptedAt: { not: null } }, select: { userId: true } });
          const check = checkCompletion(c.status, items, owners.map((o: any) => o.userId), { userId: actorUserId, role });
          if (!check.ok) throw new CompletionRefused(check.error);
          const claimed = await tx.accessReviewCampaign.updateMany({ where: { id: campaignId, organizationId, status: "open" }, data: { status: "completed", completedAt: now, completedByUserId: actorUserId } });
          if (!claimed.count) throw new CompletionRefused("campaign_not_open");
          const out: any[] = [];
          for (const i of items) {
            let applyResult = "kept";
            if (i.decision === "revoke") {
              const r = await tx.orgMembership.deleteMany({ where: { organizationId, userId: i.userId } });
              applyResult = r.count ? "removed" : "already_gone";
              // Any time-limited access they hold ends with the membership.
              await tx.privilegedAccessGrant.updateMany({ where: { organizationId, userId: i.userId, status: { in: ["pending", "active"] } }, data: { status: "revoked", endedAt: now, endedByUserId: actorUserId, endReason: "access review" } });
            } else if (i.decision === "change") {
              // Custom roles narrow operator and below only, so a move to owner/admin clears it.
              const clearsCustom = i.newRole === "owner" || i.newRole === "admin";
              const r = await tx.orgMembership.updateMany({ where: { organizationId, userId: i.userId }, data: { role: i.newRole, ...(clearsCustom ? { customRoleId: null } : {}) } });
              applyResult = r.count ? `role_changed_to_${i.newRole}` : "already_gone";
            }
            await tx.accessReviewItem.update({ where: { id: i.id }, data: { appliedAt: now, applyResult } });
            out.push({ ...i, appliedAt: now, applyResult });
          }
          return out;
        });
      } catch (e) {
        if (e instanceof CompletionRefused) return fail(e.code, e.code === "reviewer_not_admin" ? 403 : 409);
        throw e;
      }
      const reportItems: ReportItem[] = applied.map((i) => ({
        userId: i.userId, userLabel: i.userLabel, role: i.role, customRoleId: i.customRoleId ?? null, grantedAt: iso(i.grantedAt), lastActivityAt: iso(i.lastActivityAt),
        recommendation: i.recommendation, reason: i.reason, decision: i.decision, newRole: i.newRole ?? null, decidedByUserId: i.decidedByUserId ?? null, decidedAt: iso(i.decidedAt), note: i.note ?? null, applyResult: i.applyResult,
      }));
      const report = buildCertificationReport({
        organizationId,
        campaign: { id: c.id, name: c.name, createdAt: c.createdAt.toISOString(), createdByUserId: c.createdByUserId, dueAt: iso(c.dueAt), unusedDays: c.unusedDays, completedAt: now.toISOString(), completedByUserId: actorUserId },
        items: reportItems,
      });
      const removed = applied.filter((i) => i.applyResult === "removed").map((i) => i.userId as string);
      // Same follow-up as removing someone on Members (their API keys are revoked); best-effort.
      if (removed.length && deps.onRemoved) await deps.onRemoved(organizationId, removed, actorUserId).catch(() => null);
      const digest = certificationDigest(report);
      const signature = deps.sign ? await deps.sign({ organizationId, campaignId, digest, now }).catch(() => null) : null;
      await db.accessReviewCampaign.update({ where: { id: campaignId }, data: { digest, signature: signature?.jws ?? null, signingKeyId: signature?.keyId ?? null } }).catch(() => null);
      const t = report.totals;
      await audit(organizationId, "access_review.completed", campaignId, `Completed access review "${c.name}": ${t.keep} kept, ${t.revoke} removed, ${t.change} changed${signature ? " (signed)" : ""}`, actorUserId, { digest, signed: !!signature, totals: t });
      if (deps.dispatch) { try { await deps.dispatch({ organizationId, eventKind: "access.review_completed", data: { campaignId, name: c.name, kept: t.keep, revoked: t.revoke, changed: t.change, digest, signed: !!signature } }); } catch { /* best-effort */ } }
      return { ok: true, value: { report, digest, signature } };
    },

    /** Rebuilds the stored report of a completed campaign (from its applied items) for download. */
    async report(organizationId: string, campaignId: string): Promise<ServiceResult<{ report: CertificationReport; digest: string; signature: { jws: string; keyId: string } | null; matches: boolean }>> {
      const c = await db.accessReviewCampaign.findFirst({ where: { id: campaignId, organizationId } });
      if (!c) return fail("campaign_not_found", 404);
      if (c.status !== "completed" || !c.completedAt) return fail("campaign_not_completed", 409);
      const items = await db.accessReviewItem.findMany({ where: { campaignId } });
      const report = buildCertificationReport({
        organizationId,
        campaign: { id: c.id, name: c.name, createdAt: c.createdAt.toISOString(), createdByUserId: c.createdByUserId, dueAt: iso(c.dueAt), unusedDays: c.unusedDays, completedAt: c.completedAt.toISOString(), completedByUserId: c.completedByUserId ?? "" },
        items: items.map((i: any) => ({
          userId: i.userId, userLabel: i.userLabel, role: i.role, customRoleId: i.customRoleId ?? null, grantedAt: iso(i.grantedAt), lastActivityAt: iso(i.lastActivityAt),
          recommendation: i.recommendation, reason: i.reason, decision: i.decision, newRole: i.newRole ?? null, decidedByUserId: i.decidedByUserId ?? null, decidedAt: iso(i.decidedAt), note: i.note ?? null, applyResult: i.applyResult ?? null,
        })),
      });
      const digest = certificationDigest(report);
      return { ok: true, value: { report, digest: c.digest ?? digest, signature: c.signature ? { jws: c.signature, keyId: c.signingKeyId ?? "" } : null, matches: !c.digest || c.digest === digest } };
    },
  };
}

class CompletionRefused extends Error {
  constructor(public readonly code: string) { super(code); }
}
