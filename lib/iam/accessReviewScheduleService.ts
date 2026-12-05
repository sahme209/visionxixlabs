/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
/**
 * Recurring access reviews: the I/O boundary around lib/iam/accessReviewSchedule.ts.
 *
 * Owners and admins (membership role, never a time-limited elevation) set the workspace schedule. The
 * hourly run claims each due schedule by moving its nextRunAt forward in one conditional update, so two
 * overlapping runs never open the same period twice, then opens the review through the campaign service.
 * Overdue reminders are claimed the same way (remindedAt), so each review is reminded about once.
 */
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  REVIEW_START_HOUR_UTC, SCHEDULER_ACTOR, checkReviewScheduleInput, reviewPeriodStart, needsOverdueReminder, nextReviewAt, scheduledDueAt, scheduledReviewName,
  type ReviewCadence, type ReviewScheduleView, type ScheduleRunStatus,
} from "./accessReviewSchedule";

type Db = any;
export type ServiceResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number };
const fail = (error: string, status: number) => ({ ok: false as const, error, status });
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

type OpenScheduled = (organizationId: string, input: { name: string; dueAt: Date; unusedDays: number; scheduleId: string }) =>
  Promise<{ ok: true; value: { id: string } } | { ok: false; error: string; status: number }>;
type Dispatch = (input: { organizationId: string; eventKind: "access.review_overdue"; data: Record<string, unknown> }) => Promise<unknown>;
export interface OverdueNotice { organizationId: string; campaignId: string; name: string; dueAt: Date; pending: number; total: number }
type Remind = (notice: OverdueNotice) => Promise<unknown>;

export interface ScheduleRunResult { opened: number; skipped: number; failed: number; reminded: number }

/** How many due schedules and overdue reviews one hourly run handles; the rest wait an hour. */
const BATCH = 50;
const RETRY_WINDOW_MS = 24 * 3_600_000;

export function createAccessReviewScheduleService(db: Db, deps: { openScheduled: OpenScheduled; dispatch: Dispatch | null; remind: Remind | null; clock?: () => Date }) {
  const clock = deps.clock ?? (() => new Date());
  const audit = (organizationId: string, kind: string, subjectId: string, summary: string, actorUserId: string, detailJson: Record<string, unknown>) =>
    appendAuditEvent(db as AuditEventRepo, { organizationId, kind, subjectKind: "access_review", subjectId, summary, actorUserId, detailJson }).catch(() => false);

  function view(s: any): ReviewScheduleView {
    return {
      enabled: !!s.enabled, cadence: s.cadence as ReviewCadence, dueDays: s.dueDays, unusedDays: s.unusedDays, nextRunAt: iso(s.nextRunAt),
      lastRunAt: iso(s.lastRunAt), lastStatus: (s.lastStatus ?? null) as ScheduleRunStatus | null, lastCampaignId: s.lastCampaignId ?? null,
      updatedAt: s.updatedAt.toISOString(), updatedByUserId: s.updatedByUserId,
    };
  }

  async function isAdmin(organizationId: string, userId: string): Promise<boolean> {
    const m = await db.orgMembership.findUnique({ where: { userId_organizationId: { userId, organizationId } }, select: { role: true, acceptedAt: true } });
    return !!m?.acceptedAt && (m.role === "owner" || m.role === "admin");
  }

  async function reminders(now: Date): Promise<number> {
    const due = await db.accessReviewCampaign.findMany({ where: { status: "open", dueAt: { lt: now }, remindedAt: null }, orderBy: { dueAt: "asc" }, take: BATCH });
    let reminded = 0;
    for (const c of due) {
      if (!needsOverdueReminder(c, now)) continue;
      const claimed = await db.accessReviewCampaign.updateMany({ where: { id: c.id, status: "open", remindedAt: null }, data: { remindedAt: now } });
      if (!claimed?.count) continue;
      const items = await db.accessReviewItem.findMany({ where: { campaignId: c.id }, select: { decision: true } });
      const pending = items.filter((i: any) => i.decision === "pending").length;
      const notice: OverdueNotice = { organizationId: c.organizationId, campaignId: c.id, name: c.name, dueAt: c.dueAt, pending, total: items.length };
      await audit(c.organizationId, "access_review.overdue", c.id, `Access review "${c.name}" is past its due date with ${pending} of ${items.length} decision${items.length === 1 ? "" : "s"} still open`, SCHEDULER_ACTOR, { dueAt: iso(c.dueAt), pending, total: items.length });
      if (deps.dispatch) { try { await deps.dispatch({ organizationId: c.organizationId, eventKind: "access.review_overdue", data: { campaignId: c.id, name: c.name, dueAt: iso(c.dueAt), pending, total: items.length } }); } catch { /* best-effort */ } }
      if (deps.remind) await deps.remind(notice).catch(() => null);
      reminded++;
    }
    return reminded;
  }

  return {
    async get(organizationId: string): Promise<ReviewScheduleView | null> {
      const s = await db.accessReviewSchedule.findUnique({ where: { organizationId } });
      return s ? view(s) : null;
    },

    async set(organizationId: string, actorUserId: string, input: { enabled?: unknown; cadence?: unknown; dueDays?: unknown; unusedDays?: unknown }): Promise<ServiceResult<ReviewScheduleView>> {
      if (!(await isAdmin(organizationId, actorUserId))) return fail("workspace_admin_required", 403);
      const check = checkReviewScheduleInput(input);
      if (!check.ok) return fail(check.error, 400);
      const now = clock();
      const existing = await db.accessReviewSchedule.findUnique({ where: { organizationId } });
      // Keep the planned date when only the due days or threshold change; recompute on cadence change or re-enable.
      const keepNext = existing?.enabled && check.enabled && existing.cadence === check.cadence && existing.nextRunAt;
      const nextRunAt = check.enabled ? (keepNext ? existing.nextRunAt : nextReviewAt(check.cadence, now)) : null;
      const data = { enabled: check.enabled, cadence: check.cadence, dueDays: check.dueDays, unusedDays: check.unusedDays, nextRunAt, updatedByUserId: actorUserId };
      const s = await db.accessReviewSchedule.upsert({ where: { organizationId }, create: { organizationId, ...data, createdByUserId: actorUserId }, update: data });
      const summary = check.enabled
        ? `Set recurring access reviews: ${check.cadence}, due ${check.dueDays} days after opening, unused after ${check.unusedDays} days; next opens ${iso(nextRunAt)?.slice(0, 10)}`
        : "Turned off recurring access reviews";
      await audit(organizationId, "access_review.schedule_updated", s.id, summary, actorUserId, { enabled: check.enabled, cadence: check.cadence, dueDays: check.dueDays, unusedDays: check.unusedDays, nextRunAt: iso(nextRunAt), previous: existing ? { enabled: existing.enabled, cadence: existing.cadence, dueDays: existing.dueDays, unusedDays: existing.unusedDays } : null });
      return { ok: true, value: view(s) };
    },

    /** The hourly run: opens due reviews, then sends reminders for overdue ones. */
    async runDue(): Promise<ScheduleRunResult> {
      const now = clock();
      const result: ScheduleRunResult = { opened: 0, skipped: 0, failed: 0, reminded: 0 };
      const due = await db.accessReviewSchedule.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, orderBy: { nextRunAt: "asc" }, take: BATCH });
      for (const s of due) {
        const cadence = s.cadence as ReviewCadence;
        // Claim: move nextRunAt forward only if nobody else has.
        const claimed = await db.accessReviewSchedule.updateMany({ where: { id: s.id, enabled: true, nextRunAt: s.nextRunAt }, data: { nextRunAt: nextReviewAt(cadence, now), lastRunAt: now } });
        if (!claimed?.count) continue;
        let status: ScheduleRunStatus, campaignId: string | null = null;
        try {
          const r = await deps.openScheduled(s.organizationId, { name: scheduledReviewName(cadence, now), dueAt: scheduledDueAt(now, s.dueDays), unusedDays: s.unusedDays, scheduleId: s.id });
          if (r.ok) { status = "opened"; campaignId = r.value.id; result.opened++; }
          else if (r.error === "campaign_already_open") { status = "skipped_open_review"; result.skipped++; }
          else { status = "failed"; result.failed++; }
        } catch { status = "failed"; result.failed++; }
        // A failure retries hourly for a day after the planned start, then waits for the next period.
        const plannedStart = reviewPeriodStart(cadence, now).getTime() + REVIEW_START_HOUR_UTC * 3_600_000;
        const retry = status === "failed" && now.getTime() - plannedStart < RETRY_WINDOW_MS;
        await db.accessReviewSchedule.update({ where: { id: s.id }, data: { lastStatus: status, ...(campaignId ? { lastCampaignId: campaignId } : {}), ...(retry ? { nextRunAt: new Date(now.getTime() + 3_600_000) } : {}) } }).catch(() => null);
        if (status === "skipped_open_review") {
          await audit(s.organizationId, "access_review.schedule_skipped", s.id, "Didn't open the scheduled access review because the previous one is still open", SCHEDULER_ACTOR, { cadence });
        } else if (status === "failed") {
          await audit(s.organizationId, "access_review.schedule_failed", s.id, retry ? "The scheduled access review couldn't be opened; V19 tries again in an hour" : "The scheduled access review couldn't be opened; V19 tries again next period", SCHEDULER_ACTOR, { cadence });
        }
      }
      result.reminded = await reminders(now);
      return result;
    },
  };
}
