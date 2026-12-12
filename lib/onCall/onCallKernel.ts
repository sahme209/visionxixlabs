/**
 * V19 On-call kernel. Pure apart from node:crypto (signed acknowledge links).
 *
 * - Schedules: members take turns in fixed-length shifts from a start instant; an override puts
 *   someone else on call for a window. The newest override covering a moment wins.
 * - Escalation policies: up to five steps, each paging a schedule's on-call person or one member,
 *   at a minute offset from when the page started; the whole policy may repeat up to three times.
 * - Pages: one per deployment incident. A page stops escalating once someone acknowledges it and
 *   resolves when the incident is mitigated, resolved or closed in Tickets.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { decideEscalationStep } from "@/lib/incidents/escalationPolicyEngine";
import { SEVERITIES, SHIFT_HOURS_CHOICES, isSeverity, type Severity } from "./onCallPresentation";

export { ON_CALL_ERRORS, SEVERITIES, SHIFT_HOURS_CHOICES, describeShiftLength, describeStepDelay, isSeverity, type Severity } from "./onCallPresentation";

export type PageStatus = "triggered" | "acknowledged" | "resolved";
export type PageEventKind = "triggered" | "notified" | "escalated" | "nobody_on_call" | "acknowledged" | "resolved" | "reassigned";

/** Incident statuses that end paging. */
export const CLOSED_INCIDENT_STATUSES = new Set(["mitigated", "resolved", "wont_fix"]);

export const MAX_SCHEDULES = 20;
export const MAX_POLICIES = 10;
export const MAX_PARTICIPANTS = 30;
export const MAX_STEPS = 5;
export const MAX_REPEATS = 3;
/** A repeat starts this long after the last step of the previous round. */
export const REPEAT_GAP_MINUTES = 15;
/** Incidents older than this when a policy first sees them are not paged. */
export const PAGE_LOOKBACK_MS = 24 * 60 * 60 * 1000;
export const ACK_LINK_TTL_MS = 24 * 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export interface ScheduleShape { id: string; rotationStartAt: Date; shiftHours: number; participantUserIds: readonly string[] }
export interface OverrideShape { id?: string; scheduleId: string; userId: string; startsAt: Date; endsAt: Date; createdAt?: Date }

export interface OnCallNow {
  userId: string | null;
  source: "rotation" | "override" | "not_started" | "nobody";
  /** When this person's turn started and ends (the override window, or the rotation shift). */
  from: Date | null;
  until: Date | null;
}

/** Rotation shift index covering `at`, or null before the rotation starts. */
function shiftIndex(schedule: ScheduleShape, at: Date): number | null {
  const elapsed = at.getTime() - schedule.rotationStartAt.getTime();
  if (elapsed < 0) return null;
  return Math.floor(elapsed / (schedule.shiftHours * HOUR_MS));
}

function shiftWindow(schedule: ScheduleShape, index: number): { from: Date; until: Date } {
  const start = schedule.rotationStartAt.getTime() + index * schedule.shiftHours * HOUR_MS;
  return { from: new Date(start), until: new Date(start + schedule.shiftHours * HOUR_MS) };
}

/** Who the rotation alone names at `at`. */
export function rotationAt(schedule: ScheduleShape, at: Date): OnCallNow {
  if (!schedule.participantUserIds.length) return { userId: null, source: "nobody", from: null, until: null };
  const index = shiftIndex(schedule, at);
  if (index === null) return { userId: null, source: "not_started", from: null, until: schedule.rotationStartAt };
  const window = shiftWindow(schedule, index);
  return { userId: schedule.participantUserIds[index % schedule.participantUserIds.length], source: "rotation", ...window };
}

/** Who is on call at `at`, overrides first (the newest covering override wins). */
export function onCallAt(schedule: ScheduleShape, overrides: readonly OverrideShape[], at: Date): OnCallNow {
  const covering = overrides
    .filter((o) => o.scheduleId === schedule.id && o.startsAt.getTime() <= at.getTime() && at.getTime() < o.endsAt.getTime())
    .sort((a, b) => (b.createdAt?.getTime() ?? b.startsAt.getTime()) - (a.createdAt?.getTime() ?? a.startsAt.getTime()));
  if (covering[0]) return { userId: covering[0].userId, source: "override", from: covering[0].startsAt, until: covering[0].endsAt };
  return rotationAt(schedule, at);
}

/** The next `count` rotation shifts after the one covering `from` (overrides listed separately). */
export function upcomingShifts(schedule: ScheduleShape, from: Date, count: number): Array<{ userId: string; from: Date; until: Date }> {
  if (!schedule.participantUserIds.length) return [];
  const current = shiftIndex(schedule, from);
  const first = current === null ? 0 : current + 1;
  const out: Array<{ userId: string; from: Date; until: Date }> = [];
  for (let i = first; i < first + Math.max(0, Math.min(count, 30)); i++) {
    out.push({ userId: schedule.participantUserIds[i % schedule.participantUserIds.length], ...shiftWindow(schedule, i) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Validation (inputs from the cockpit and the desktop app)
// ---------------------------------------------------------------------------

export type Invalid = { ok: false; error: string };
type Valid<T> = { ok: true; value: T };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  return name.length >= 1 && name.length <= 80 ? name : null;
}

function validTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return value; } catch { return null; }
}

function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export interface ScheduleInput { name: string; timeZone: string; rotationStartAt: Date; shiftHours: number; participantUserIds: string[] }

/** `memberIds` are the workspace's accepted members: only they can be on a rotation. */
export function validateSchedule(raw: Record<string, unknown> | null, memberIds: ReadonlySet<string>): Valid<ScheduleInput> | Invalid {
  if (!raw) return { ok: false, error: "invalid_payload" };
  const name = cleanName(raw.name);
  if (!name) return { ok: false, error: "name_required" };
  const timeZone = validTimeZone(raw.timeZone ?? "UTC");
  if (!timeZone) return { ok: false, error: "time_zone_invalid" };
  const rotationStartAt = parseInstant(raw.rotationStartAt);
  if (!rotationStartAt) return { ok: false, error: "start_invalid" };
  const shiftHours = Number(raw.shiftHours);
  if (!(SHIFT_HOURS_CHOICES as readonly number[]).includes(shiftHours)) return { ok: false, error: "shift_length_invalid" };
  if (!Array.isArray(raw.participantUserIds)) return { ok: false, error: "participants_required" };
  const participants = raw.participantUserIds.filter(isId);
  if (participants.length !== raw.participantUserIds.length || participants.length < 1 || participants.length > MAX_PARTICIPANTS) return { ok: false, error: "participants_required" };
  if (participants.some((id) => !memberIds.has(id))) return { ok: false, error: "participant_not_member" };
  // The same person may appear twice (e.g. a two-person team doing alternate weekends) but not back to back.
  if (participants.some((id, i) => i > 0 && participants[i - 1] === id)) return { ok: false, error: "participant_repeated" };
  return { ok: true, value: { name, timeZone, rotationStartAt, shiftHours, participantUserIds: participants } };
}

export interface OverrideInput { scheduleId: string; userId: string; startsAt: Date; endsAt: Date }

export function validateOverride(raw: Record<string, unknown> | null, memberIds: ReadonlySet<string>, now: Date): Valid<OverrideInput> | Invalid {
  if (!raw || !isId(raw.scheduleId)) return { ok: false, error: "invalid_payload" };
  if (!isId(raw.userId) || !memberIds.has(raw.userId)) return { ok: false, error: "participant_not_member" };
  const startsAt = parseInstant(raw.startsAt);
  const endsAt = parseInstant(raw.endsAt);
  if (!startsAt || !endsAt || endsAt.getTime() <= startsAt.getTime()) return { ok: false, error: "window_invalid" };
  if (endsAt.getTime() <= now.getTime()) return { ok: false, error: "window_in_past" };
  if (endsAt.getTime() - startsAt.getTime() > 31 * 24 * HOUR_MS) return { ok: false, error: "window_too_long" };
  return { ok: true, value: { scheduleId: raw.scheduleId, userId: raw.userId, startsAt, endsAt } };
}

/** Longest stretch one person can cover in one go from the desktop app. */
export const MAX_COVER_HOURS = 7 * 24;

/**
 * A member covers a shift themselves ("I'll cover"): the override is always for the caller, who must be
 * in the schedule's rotation (or an owner/admin). Starts now unless a later start is given; at most 7 days.
 */
export function validateCover(raw: Record<string, unknown> | null, ctx: { userId: string; isAdmin: boolean; participantUserIds: readonly string[]; now: Date }): Valid<OverrideInput> | Invalid {
  if (!raw || !isId(raw.scheduleId)) return { ok: false, error: "invalid_payload" };
  if (!ctx.isAdmin && !ctx.participantUserIds.includes(ctx.userId)) return { ok: false, error: "cover_not_participant" };
  const startsAt = raw.startsAt === undefined || raw.startsAt === null ? ctx.now : parseInstant(raw.startsAt);
  const endsAt = parseInstant(raw.endsAt);
  if (!startsAt || !endsAt || endsAt.getTime() <= startsAt.getTime()) return { ok: false, error: "window_invalid" };
  if (endsAt.getTime() <= ctx.now.getTime() || startsAt.getTime() < ctx.now.getTime() - 5 * 60_000) return { ok: false, error: "window_in_past" };
  if (endsAt.getTime() - startsAt.getTime() > MAX_COVER_HOURS * HOUR_MS) return { ok: false, error: "cover_too_long" };
  return { ok: true, value: { scheduleId: raw.scheduleId, userId: ctx.userId, startsAt: new Date(Math.max(startsAt.getTime(), ctx.now.getTime())), endsAt } };
}

export type StepTarget = { kind: "schedule" | "user"; id: string };
/** Most people or schedules one step can page at once (the first target plus `also`). */
export const MAX_STEP_TARGETS = 5;
/** `target` is the step's first target; `also` holds any others paged at the same moment. */
export interface PolicyStep { afterMinutes: number; target: StepTarget; also?: StepTarget[] }
/** Every target a step pages, first one first. */
export const stepTargets = (step: PolicyStep): StepTarget[] => [step.target, ...(step.also ?? [])];
export interface PolicyInput { name: string; severities: Severity[]; steps: PolicyStep[]; repeatTimes: number }

export function validatePolicy(raw: Record<string, unknown> | null, known: { scheduleIds: ReadonlySet<string>; memberIds: ReadonlySet<string> }): Valid<PolicyInput> | Invalid {
  if (!raw) return { ok: false, error: "invalid_payload" };
  const name = cleanName(raw.name);
  if (!name) return { ok: false, error: "name_required" };
  if (!Array.isArray(raw.severities) || !raw.severities.length || !raw.severities.every(isSeverity)) return { ok: false, error: "severities_required" };
  const severities = SEVERITIES.filter((s) => (raw.severities as unknown[]).includes(s));
  const repeatTimes = Number(raw.repeatTimes ?? 0);
  if (!Number.isInteger(repeatTimes) || repeatTimes < 0 || repeatTimes > MAX_REPEATS) return { ok: false, error: "repeat_invalid" };
  const parsed = parseSteps(raw.steps);
  if (!parsed.ok) return parsed;
  for (const target of parsed.value.flatMap(stepTargets)) {
    if (target.kind === "schedule" && !known.scheduleIds.has(target.id)) return { ok: false, error: "step_schedule_unknown" };
    if (target.kind === "user" && !known.memberIds.has(target.id)) return { ok: false, error: "participant_not_member" };
  }
  return { ok: true, value: { name, severities, steps: parsed.value, repeatTimes } };
}

/** Steps as stored (also used to read stepsJson back safely). */
export function parseSteps(raw: unknown): Valid<PolicyStep[]> | Invalid {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_STEPS) return { ok: false, error: "steps_required" };
  const steps: PolicyStep[] = [];
  for (const item of raw) {
    const s = item as { afterMinutes?: unknown; target?: { kind?: unknown; id?: unknown }; also?: unknown } | null;
    const after = Number(s?.afterMinutes);
    if (!Number.isInteger(after) || after < 0 || after > 1440) return { ok: false, error: "step_delay_invalid" };
    if (!s?.target || (s.target.kind !== "schedule" && s.target.kind !== "user") || !isId(s.target.id)) return { ok: false, error: "step_target_invalid" };
    const also: StepTarget[] = [];
    if (s.also !== undefined && s.also !== null) {
      if (!Array.isArray(s.also) || s.also.length > MAX_STEP_TARGETS - 1) return { ok: false, error: "step_targets_too_many" };
      const seen = new Set([`${s.target.kind}:${s.target.id}`]);
      for (const extra of s.also as Array<{ kind?: unknown; id?: unknown } | null>) {
        if (!extra || (extra.kind !== "schedule" && extra.kind !== "user") || !isId(extra.id)) return { ok: false, error: "step_target_invalid" };
        if (seen.has(`${extra.kind}:${extra.id}`)) return { ok: false, error: "step_target_repeated" };
        seen.add(`${extra.kind}:${extra.id}`);
        also.push({ kind: extra.kind, id: extra.id });
      }
    }
    steps.push({ afterMinutes: after, target: { kind: s.target.kind, id: s.target.id }, ...(also.length ? { also } : {}) });
  }
  if (steps[0].afterMinutes !== 0) return { ok: false, error: "first_step_not_immediate" };
  if (steps.some((step, i) => i > 0 && step.afterMinutes <= steps[i - 1].afterMinutes)) return { ok: false, error: "step_delays_not_increasing" };
  return { ok: true, value: steps };
}

/** The first policy (oldest) that pages for this severity. */
export function policyFor<T extends { severities: readonly string[]; createdAt: Date }>(policies: readonly T[], severity: string): T | null {
  return [...policies].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).find((p) => p.severities.includes(severity)) ?? null;
}

// ---------------------------------------------------------------------------
// Escalation
// ---------------------------------------------------------------------------

export interface EscalationPlan { index: number; step: PolicyStep; nextEscalationAt: Date | null }

/** Which step should be paged now for a page triggered at `triggeredAt`. */
export function escalationAt(steps: readonly PolicyStep[], repeatTimes: number, triggeredAt: Date, now: Date): EscalationPlan | null {
  const ageMinutes = Math.floor((now.getTime() - triggeredAt.getTime()) / MINUTE_MS);
  const decision = decideEscalationStep({ stepOffsetsMinutes: steps.map((s) => s.afterMinutes), repeatTimes, ageMinutes, repeatGapMinutes: REPEAT_GAP_MINUTES });
  if (decision.index === null) return null;
  return {
    index: decision.index,
    step: steps[decision.index % steps.length],
    nextEscalationAt: decision.nextAtMinutes === null ? null : new Date(triggeredAt.getTime() + decision.nextAtMinutes * MINUTE_MS),
  };
}

/** Resolve a step's target to the person to page right now (null when nobody is on call). */
export function resolveTarget(target: StepTarget, schedules: readonly ScheduleShape[], overrides: readonly OverrideShape[], memberIds: ReadonlySet<string>, at: Date): string | null {
  if (target.kind === "user") return memberIds.has(target.id) ? target.id : null;
  const schedule = schedules.find((s) => s.id === target.id);
  if (!schedule) return null;
  const who = onCallAt(schedule, overrides, at).userId;
  return who && memberIds.has(who) ? who : null;
}

/** Everyone a step pages right now, each person once (empty when it reaches nobody). */
export function resolveStep(step: PolicyStep, schedules: readonly ScheduleShape[], overrides: readonly OverrideShape[], memberIds: ReadonlySet<string>, at: Date): string[] {
  const out: string[] = [];
  for (const target of stepTargets(step)) {
    const who = resolveTarget(target, schedules, overrides, memberIds, at);
    if (who && !out.includes(who)) out.push(who);
  }
  return out;
}

/**
 * "Escalate now": the step after `currentIndex`, and when the one after that falls due. Later steps keep
 * their original times (counted from when the page started), so pressing it never delays anyone.
 * Null when the policy has no step left.
 */
export function escalateNowPlan(steps: readonly PolicyStep[], repeatTimes: number, triggeredAt: Date, currentIndex: number): EscalationPlan | null {
  if (!steps.length) return null;
  const rounds = 1 + Math.max(0, Math.min(MAX_REPEATS, Math.floor(repeatTimes)));
  const index = currentIndex + 1;
  if (index >= steps.length * rounds) return null;
  const cycle = steps[steps.length - 1].afterMinutes + REPEAT_GAP_MINUTES;
  const offset = (i: number) => Math.floor(i / steps.length) * cycle + steps[i % steps.length].afterMinutes;
  return { index, step: steps[index % steps.length], nextEscalationAt: index + 1 < steps.length * rounds ? new Date(triggeredAt.getTime() + offset(index + 1) * MINUTE_MS) : null };
}

// ---------------------------------------------------------------------------
// Signed acknowledge links (email)
// ---------------------------------------------------------------------------

export function onCallTokenSecret(env: Record<string, string | undefined> = process.env): string | null {
  const s = env.ON_CALL_TOKEN_SECRET?.trim() || env.SUPPORT_TOKEN_SECRET?.trim() || env.NEXTAUTH_SECRET?.trim() || env.AUTH_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
}

const mac = (secret: string, body: string) => createHmac("sha256", secret).update(`v19-on-call:ack:${body}`).digest("base64url");

/** A link that acknowledges one page as one person. Expires after a day. */
export function issueAckToken(secret: string, pageId: string, userId: string, now = new Date()): string {
  const body = Buffer.from(JSON.stringify({ p: pageId, u: userId, exp: now.getTime() + ACK_LINK_TTL_MS }), "utf8").toString("base64url");
  return `${body}.${mac(secret, body)}`;
}

export function verifyAckToken(secret: string, token: unknown, now = new Date()): { pageId: string; userId: string } | null {
  if (typeof token !== "string" || token.length > 1000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = Buffer.from(mac(secret, body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { p?: unknown; u?: unknown; exp?: unknown };
    if (!isId(p.p) || !isId(p.u) || typeof p.exp !== "number" || p.exp <= now.getTime()) return null;
    return { pageId: p.p, userId: p.u };
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Page email
// ---------------------------------------------------------------------------

export interface IncidentCause {
  /** One line: what change the incident is linked to. */
  label: string;
  repository?: string | null;
  commitSha?: string | null;
  environment?: string | null;
  pullRequestUrl?: string | null;
  workflowUrl?: string | null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const safeHttps = (url: string | null | undefined) => (url && /^https:\/\/[^\s"<>]+$/.test(url) ? url : null);

/** Tells the person whose shift someone else picked up. Plain words, no links needed. */
export function renderCoverEmail(input: { coverName: string; scheduleName: string; from: string; until: string }): { subject: string; text: string; html: string } {
  const subject = `[V19 On-call] ${input.coverName} is covering your shift on ${input.scheduleName}`.slice(0, 200);
  const line = `${input.coverName} is covering your on-call shift on ${input.scheduleName} from ${input.from} to ${input.until}. You won't be paged for that schedule in that window.`;
  const text = [line, "", "If that's not right, ask them to hand it back in the V19 desktop app (Tickets → On-call), or an owner or admin can remove it in the cockpit."].join("\n");
  const html = `<p>${escapeHtml(line)}</p><p style="color:#666">If that's not right, ask them to hand it back in the V19 desktop app (Tickets → On-call), or an owner or admin can remove it in the cockpit.</p>`;
  return { subject, text, html };
}

export function renderPageEmail(input: { title: string; severity: string; summary?: string | null; cause: IncidentCause | null; ackUrl: string | null; openUrl: string; escalated: boolean; lead?: string }): { subject: string; text: string; html: string } {
  const severity = input.severity.toUpperCase();
  const subject = `[V19 On-call] ${severity}: ${input.title}`.slice(0, 200);
  const causeLine = input.cause ? `Linked change: ${input.cause.label}` : "Linked change: not recorded for this incident";
  const links = [safeHttps(input.cause?.pullRequestUrl) && `Pull request: ${input.cause?.pullRequestUrl}`, safeHttps(input.cause?.workflowUrl) && `Workflow run: ${input.cause?.workflowUrl}`].filter(Boolean) as string[];
  const lead = input.lead ? input.lead : input.escalated ? "Nobody acknowledged this page yet, so it moved to you." : "You're on call and V19 is paging you.";
  const text = [
    lead, "", `${severity}: ${input.title}`, input.summary ? input.summary : null, causeLine, ...links, "",
    input.ackUrl ? `Acknowledge (stops escalation): ${input.ackUrl}` : "Acknowledge it in the V19 desktop app or the cockpit.",
    `Open in V19: ${input.openUrl}`, "", "You get this because you're on call in a V19 escalation policy.",
  ].filter((line) => line !== null).join("\n");
  const html = `<p>${escapeHtml(lead)}</p><p><strong>${escapeHtml(severity)}: ${escapeHtml(input.title)}</strong></p>${input.summary ? `<p>${escapeHtml(input.summary)}</p>` : ""}<p>${escapeHtml(causeLine)}</p>${links.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}${input.ackUrl ? `<p><a href="${escapeHtml(input.ackUrl)}">Acknowledge this page</a> (stops escalation)</p>` : ""}<p><a href="${escapeHtml(input.openUrl)}">Open in V19</a></p><p style="color:#666">You get this because you're on call in a V19 escalation policy.</p>`;
  return { subject, text, html };
}
