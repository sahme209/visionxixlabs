/**
 * Deploy calendar storage: read the calendar for one workspace, book and cancel slots, the workspace
 * rules, and personal subscription links. Booking takes a per-environment Postgres advisory lock so two
 * people can't both book the last free time when overlaps are refused. Every change is audited.
 */
import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  checkSlot, mergeDeploys, parseCalendarPolicy, parseSlotInput, freezeSpans, suggestOpenings,
  type CalendarDeploy, type CalendarEnvironment, type CalendarPolicy, type CalendarSlot, type SlotCheck,
} from "./calendarKernel";
import { FEED_DAYS_AHEAD, FEED_DAYS_BACK, FEED_FREEZE_DAYS_AHEAD } from "./calendarFeed";
import { decideRunSlotGate, slotGateEnabled, withSlotGate, type RunSlotGateOutcome } from "./slotGate";
import { externalProviderLabel, runFinishedWell } from "@/lib/deployLanes/laneKernel";
import { NEXT_OPENING_DAYS, retriedSlot } from "./slotApi";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { slotSignalData, type SlotSignalKind } from "./slotSignals";
import { parseRepeat, parseSlotChange, seriesOccurrences, timeChanged, type RepeatEvery } from "./slotSeries";

const DAY = 86_400_000;
/** The calendar reads a week back (planned against what happened) and the booking horizon ahead. */
export const CALENDAR_DAYS_BACK = 7;
export const CALENDAR_DAYS_AHEAD = 90;
const ROW_LIMIT = 1000;

type Fail = { ok: false; error: string; status: number };
type SlotRow = {
  id: string; environmentId: string; title: string; repositoryFullName: string | null; ref: string | null; note: string | null;
  startsAt: Date; endsAt: Date; bookedByLabel: string; bookedByUserId: string | null; status: string;
  cancelledAt: Date | null; cancelledByLabel: string | null; createdAt: Date; seriesId?: string | null;
};
const SLOT_SELECT = { id: true, environmentId: true, title: true, repositoryFullName: true, ref: true, note: true, startsAt: true, endsAt: true, bookedByLabel: true, bookedByUserId: true, status: true, cancelledAt: true, cancelledByLabel: true, createdAt: true, seriesId: true } as const;

export function toSlot(r: SlotRow): CalendarSlot {
  return {
    id: r.id, environmentId: r.environmentId, title: r.title, repositoryFullName: r.repositoryFullName, ref: r.ref, note: r.note,
    startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString(), bookedBy: r.bookedByLabel, bookedByUserId: r.bookedByUserId,
    status: r.status === "cancelled" ? "cancelled" : "booked", cancelledAt: r.cancelledAt?.toISOString() ?? null, cancelledBy: r.cancelledByLabel, createdAt: r.createdAt.toISOString(), seriesId: r.seriesId ?? null,
  };
}

async function environments(organizationId: string): Promise<CalendarEnvironment[]> {
  const rows = await prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 50, select: { id: true, name: true, tier: true, changeWindowRuleJson: true, laneMode: true, tags: true } });
  return rows.map((e) => ({ id: e.id, name: e.name, tier: String(e.tier), changeWindowRuleJson: e.changeWindowRuleJson, laneMode: e.laneMode, slotRequired: slotGateEnabled(e.tags) }));
}

export async function readPolicy(organizationId: string): Promise<CalendarPolicy> {
  const row = await prisma.deployCalendarPolicy.findUnique({ where: { organizationId } });
  return parseCalendarPolicy(row);
}

async function personLabel(userId: string): Promise<string> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } }).catch(() => null);
  return (u?.name || u?.email || "A workspace member").slice(0, 120);
}

export interface CalendarData {
  environments: CalendarEnvironment[];
  slots: CalendarSlot[];
  /** Deploys that finished successfully in the last week; null when they couldn't be read. */
  deploys: CalendarDeploy[] | null;
  policy: CalendarPolicy;
  /** The caller's own subscription link, if any (never the link itself: only its hash is kept). */
  myFeed: { id: string; createdAt: string; lastReadAt: string | null } | null;
  me: string;
  meId: string;
  /** Workspace members a slot can be handed to (the caller left out); empty when they couldn't be read. */
  members: Array<{ id: string; label: string }>;
  readAt: string;
}

export async function readCalendar(organizationId: string, userId: string, now = new Date()): Promise<CalendarData | null> {
  const envs = await environments(organizationId).catch(() => null);
  if (!envs) return null;
  const since = new Date(now.getTime() - (CALENDAR_DAYS_BACK + 1) * DAY);
  const until = new Date(now.getTime() + (CALENDAR_DAYS_AHEAD + 1) * DAY);
  const [slotRows, deployRows, policy, feed, outside] = await Promise.all([
    prisma.deploySlot.findMany({ where: { organizationId, endsAt: { gte: since }, startsAt: { lte: until } }, orderBy: { startsAt: "asc" }, take: ROW_LIMIT, select: SLOT_SELECT }).catch(() => null),
    prisma.deploymentExecution.findMany({ where: { organizationId, conclusion: "success", completedAt: { gte: since } }, orderBy: { completedAt: "desc" }, take: ROW_LIMIT, select: { id: true, environmentId: true, repositoryFullName: true, completedAt: true, createdAt: true, triggeredByUserId: true } }).catch(() => null),
    readPolicy(organizationId).catch(() => null),
    prisma.deployCalendarFeed.findFirst({ where: { organizationId, userId, revokedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true, lastReadAt: true } }).catch(() => null),
    outsideDeploys(organizationId, since),
  ]);
  if (!slotRows || !policy) return null;
  const ids = [...new Set((deployRows ?? []).map((r) => r.triggeredByUserId).filter((id): id is string => Boolean(id)))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  const nameOf = new Map(users.map((u) => [u.id, u.name ?? u.email ?? ""]));
  const deploys = deployRows ? deployRows.flatMap((r): CalendarDeploy[] => (r.completedAt ? [{ id: r.id, environmentId: r.environmentId, at: r.completedAt.toISOString(), startedAt: r.createdAt.toISOString(), repositoryFullName: r.repositoryFullName, by: r.triggeredByUserId ? nameOf.get(r.triggeredByUserId) || undefined : undefined }] : [])) : null;
  return {
    environments: envs, slots: slotRows.map(toSlot), deploys: deploys && mergeDeploys(deploys, outside), policy,
    myFeed: feed ? { id: feed.id, createdAt: feed.createdAt.toISOString(), lastReadAt: feed.lastReadAt?.toISOString() ?? null } : null,
    me: await personLabel(userId), meId: userId, members: await handOverMembers(organizationId, userId), readAt: now.toISOString(),
  };
}

/** Accepted members other than the caller, by name, for the hand-over picker. Best-effort. */
async function handOverMembers(organizationId: string, userId: string): Promise<Array<{ id: string; label: string }>> {
  try {
    const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null }, userId: { not: userId } }, take: 200, select: { userId: true } });
    const users = rows.length ? await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true, email: true } }) : [];
    return users.map((u) => ({ id: u.id, label: (u.name || u.email || "A workspace member").slice(0, 120) })).sort((a, b) => a.label.localeCompare(b.label));
  } catch {
    return [];
  }
}

/** "owner/name" from an Agent gateway target ("owner/name@ref"), or undefined when it isn't one. */
function targetRepository(target: string): string | undefined {
  const repo = target.split("@")[0]?.trim() ?? "";
  return /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) ? repo : undefined;
}

/**
 * Deploys V19 saw go out without starting them itself, for planned against what happened (round 5):
 * GitHub Actions runs and outside tools' runs that held a deploy lane and finished well, and deploys an
 * agent or pipeline asked the Agent gateway for and reported as succeeded. Best-effort: what can't be
 * read is left out (V19's own runs still show). A run V19 never heard of can't be listed.
 */
async function outsideDeploys(organizationId: string, since: Date): Promise<CalendarDeploy[]> {
  const out: CalendarDeploy[] = [];
  try {
    const claims = await prisma.deployLaneClaim.findMany({ where: { organizationId, source: { in: ["github_run", "external_gate"] }, state: "finished", endReason: "run_completed", endedAt: { gte: since } }, orderBy: { endedAt: "desc" }, take: 300, select: { id: true, environmentId: true, source: true, provider: true, repositoryFullName: true, actorLabel: true, startedAt: true, requestedAt: true, endedAt: true } });
    const events = claims.length ? await prisma.deployLaneEvent.findMany({ where: { organizationId, kind: "finished", claimId: { in: claims.map((c) => c.id) } }, select: { claimId: true, detail: true }, take: 600 }) : [];
    const well = new Set(events.filter((e) => runFinishedWell(e.detail)).map((e) => e.claimId));
    for (const c of claims) {
      if (!c.endedAt || !well.has(c.id)) continue;
      const github = c.source === "github_run";
      out.push({ id: `lane:${c.id}`, environmentId: c.environmentId, at: c.endedAt.toISOString(), startedAt: (c.startedAt ?? c.requestedAt).toISOString(), ...(github ? { repositoryFullName: c.repositoryFullName } : {}), by: github ? c.actorLabel : c.repositoryFullName, via: github ? "GitHub Actions" : externalProviderLabel(c.provider) });
    }
  } catch { /* best-effort */ }
  try {
    const rows = await prisma.agentGatewayRequest.findMany({ where: { organizationId, actionKind: "deploy", environmentId: { not: null }, outcome: "succeeded", outcomeAt: { gte: since } }, orderBy: { outcomeAt: "desc" }, take: 300, select: { id: true, environmentId: true, agentName: true, target: true, decidedAt: true, createdAt: true, outcomeAt: true } });
    for (const r of rows) {
      if (!r.environmentId || !r.outcomeAt) continue;
      const repo = targetRepository(r.target);
      out.push({ id: `gateway:${r.id}`, environmentId: r.environmentId, at: r.outcomeAt.toISOString(), startedAt: (r.decidedAt ?? r.createdAt).toISOString(), ...(repo ? { repositoryFullName: repo } : {}), by: r.agentName.slice(0, 80), via: "Agent gateway" });
    }
  } catch { /* best-effort */ }
  return out;
}

/**
 * Tells the workspace's webhook endpoints about a slot (deploy_slot.*). Best-effort and after the
 * change is saved and audited: a webhook outage never fails or delays a booking's answer.
 */
async function tell(organizationId: string, eventKind: SlotSignalKind, slot: CalendarSlot, extra: Record<string, unknown> = {}, environmentName?: string): Promise<void> {
  try {
    const name = environmentName ?? (await prisma.environment.findFirst({ where: { id: slot.environmentId, organizationId }, select: { name: true } }))?.name ?? "";
    await dispatchWebhookEvent({ organizationId, eventKind, data: { ...slotSignalData(slot, name), ...extra } });
  } catch { /* best-effort */ }
}

/**
 * Successful deploys since a time, as planned-against-happened reads them: V19's own runs plus the
 * outside runs V19 saw. Null when V19's own runs couldn't be read, so a caller never calls a slot missed
 * on a failed read.
 */
export async function deploysSince(organizationId: string, since: Date): Promise<CalendarDeploy[] | null> {
  const rows = await prisma.deploymentExecution.findMany({ where: { organizationId, conclusion: "success", completedAt: { gte: since } }, orderBy: { completedAt: "desc" }, take: ROW_LIMIT, select: { id: true, environmentId: true, repositoryFullName: true, completedAt: true, createdAt: true } }).catch(() => null);
  if (!rows) return null;
  const own = rows.flatMap((r): CalendarDeploy[] => (r.completedAt ? [{ id: r.id, environmentId: r.environmentId, at: r.completedAt.toISOString(), startedAt: r.createdAt.toISOString(), repositoryFullName: r.repositoryFullName }] : []));
  return mergeDeploys(own, await outsideDeploys(organizationId, since));
}

/* ── Booking ──────────────────────────────────────────────────────── */

/** What a repeating booking did: the slots made (the first included), the ones left out and why. */
export interface SeriesBooked { id: string; every: RepeatEvery; slots: CalendarSlot[]; skipped: Array<{ startsAt: string; reason: string }>; beyond: number; warned: number }
const REPEAT_WORDS: Record<RepeatEvery, string> = { day: "every day", weekday: "every weekday", week: "every week", two_weeks: "every two weeks" };

/**
 * Book a slot for `userId`. Pipelines (/api/v1/deploy-slots) also pass `via` (the API key, kept in the
 * label and the audit), `next` (book the first clear time of that many minutes instead of the given
 * time, found under the same lock) and `reuseByTitle` (a retry with the same title returns the slot it
 * already booked instead of a second one).
 */
export async function bookSlot(input: { organizationId: string; userId: string; body: unknown; now?: Date; via?: { apiKeyId: string; apiKeyName: string | null }; next?: { minutes: number }; reuseByTitle?: boolean }): Promise<{ ok: true; slot: CalendarSlot; check: SlotCheck; reused?: boolean; series?: SeriesBooked } | Fail> {
  const now = input.now ?? new Date();
  const parsed = parseSlotInput(input.body, now);
  if (!parsed.ok) return { ok: false, error: parsed.error, status: parsed.error === "environment_not_found" ? 404 : 400 };
  const repeat = parseRepeat(input.body);
  if (!repeat.ok) return { ok: false, error: repeat.error, status: 400 };
  let v = parsed.value;
  const person = await personLabel(input.userId);
  const label = input.via ? `${person} (API key${input.via.apiKeyName ? ` ${input.via.apiKeyName}` : ""})`.slice(0, 160) : person;
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`deploy_calendar:${input.organizationId}:${v.environmentId}`}))`;
      const env = await tx.environment.findFirst({ where: { id: v.environmentId, organizationId: input.organizationId }, select: { id: true, name: true, tier: true, changeWindowRuleJson: true, laneMode: true } });
      if (!env) return { ok: false as const, error: "environment_not_found", status: 404 };
      const policy = parseCalendarPolicy(await tx.deployCalendarPolicy.findUnique({ where: { organizationId: input.organizationId } }));
      const environment = { id: env.id, name: env.name, tier: String(env.tier), changeWindowRuleJson: env.changeWindowRuleJson, laneMode: env.laneMode };
      if (input.reuseByTitle || input.next) {
        const ahead = (await tx.deploySlot.findMany({ where: { organizationId: input.organizationId, environmentId: env.id, status: "booked", endsAt: { gt: now }, startsAt: { lt: new Date(now.getTime() + NEXT_OPENING_DAYS * DAY) } }, orderBy: { startsAt: "asc" }, take: 500, select: SLOT_SELECT })).map(toSlot);
        const again = input.reuseByTitle ? retriedSlot(ahead, { environmentId: env.id, ownerId: input.userId, title: v.title, now }) : null;
        if (again) {
          const check = checkSlot({ environment, startsAt: new Date(again.startsAt), endsAt: new Date(again.endsAt), slots: ahead, policy, exceptId: again.id });
          return { ok: true as const, slot: again, check, envName: env.name, reused: true };
        }
        if (input.next) {
          const [opening] = suggestOpenings({ environment, minutes: input.next.minutes, from: now, slots: ahead, policy, limit: 1, days: NEXT_OPENING_DAYS });
          if (!opening) return { ok: false as const, error: "slot_no_opening", status: 409 };
          v = { ...v, startsAt: new Date(opening.startsAt), endsAt: new Date(opening.endsAt) };
        }
      }
      const near = await tx.deploySlot.findMany({ where: { organizationId: input.organizationId, environmentId: env.id, status: "booked", startsAt: { lt: v.endsAt }, endsAt: { gt: v.startsAt } }, take: 50, select: SLOT_SELECT });
      const check = checkSlot({ environment, startsAt: v.startsAt, endsAt: v.endsAt, slots: near.map(toSlot), policy });
      if (check.verdict === "refuse") return { ok: false as const, error: check.refusal ?? "slot_gate_closed", status: 409 };
      const seriesId = repeat.value ? `ser_${randomBytes(12).toString("base64url")}` : null;
      const data = { organizationId: input.organizationId, environmentId: env.id, title: v.title, repositoryFullName: v.repositoryFullName, ref: v.ref, note: v.note, bookedByUserId: input.userId, bookedByLabel: label, seriesId };
      const row = await tx.deploySlot.create({ data: { ...data, startsAt: v.startsAt, endsAt: v.endsAt }, select: SLOT_SELECT });
      if (!repeat.value || !seriesId) return { ok: true as const, slot: toSlot(row), check, envName: env.name, reused: false };
      // The rest of the train: each one checked on its own under the same lock. One the gate would
      // refuse is left out and reported, so a freeze in week 5 doesn't lose the other weeks.
      const { occurrences, beyond } = seriesOccurrences({ startsAt: v.startsAt, endsAt: v.endsAt, repeat: repeat.value, now });
      const rest = occurrences.slice(1);
      const booked = rest.length ? (await tx.deploySlot.findMany({ where: { organizationId: input.organizationId, environmentId: env.id, status: "booked", startsAt: { lt: rest[rest.length - 1].endsAt }, endsAt: { gt: rest[0].startsAt } }, take: 1000, select: SLOT_SELECT })).map(toSlot) : [];
      const made: CalendarSlot[] = [toSlot(row)];
      const skipped: SeriesBooked["skipped"] = [];
      let warned = check.verdict === "warn" ? 1 : 0;
      for (const o of rest) {
        const c = checkSlot({ environment, startsAt: o.startsAt, endsAt: o.endsAt, slots: booked, policy });
        if (c.verdict === "refuse") { skipped.push({ startsAt: o.startsAt.toISOString(), reason: c.refusal ?? "slot_gate_closed" }); continue; }
        if (c.verdict === "warn") warned++;
        const r = toSlot(await tx.deploySlot.create({ data: { ...data, startsAt: o.startsAt, endsAt: o.endsAt }, select: SLOT_SELECT }));
        made.push(r);
        booked.push(r);
      }
      return { ok: true as const, slot: toSlot(row), check, envName: env.name, reused: false, series: { id: seriesId, every: repeat.value.every, slots: made, skipped, beyond, warned } };
    }, { timeout: 15_000 });
    if (!result.ok) return result;
    if (result.reused) return { ok: true, slot: result.slot, check: result.check, reused: true };
    const warn = result.check.verdict === "warn" ? ` (booked with a warning: ${result.check.overlaps.length ? "overlaps another slot" : "the window closes or a freeze starts during it"})` : "";
    if (result.series) {
      const sr = result.series;
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.series_booked", subjectKind: "environment", subjectId: result.slot.environmentId, summary: `${label} booked a repeating deploy slot on ${result.envName}: ${result.slot.title}, ${REPEAT_WORDS[sr.every]} from ${result.slot.startsAt}, ${sr.slots.length} slot${sr.slots.length === 1 ? "" : "s"}${sr.skipped.length ? ` (${sr.skipped.length} left out: the gate would refuse them)` : ""}`, actorUserId: input.userId, detailJson: { seriesId: sr.id, every: sr.every, slotIds: sr.slots.map((x) => x.id), skipped: sr.skipped, beyond: sr.beyond, warned: sr.warned } }).catch(() => undefined);
      await tell(input.organizationId, "deploy_slot.booked", result.slot, { verdict: result.check.verdict, series: { every: sr.every, slots: sr.slots.length, skipped: sr.skipped.length } }, result.envName);
      return { ok: true, slot: result.slot, check: result.check, reused: false, series: sr };
    }
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.slot_booked", subjectKind: "environment", subjectId: result.slot.environmentId, summary: `${label} booked a deploy slot on ${result.envName}: ${result.slot.title}, ${result.slot.startsAt} to ${result.slot.endsAt}${warn}`, actorUserId: input.userId, detailJson: { slotId: result.slot.id, verdict: result.check.verdict, overlaps: result.check.overlaps.map((s) => s.id), fit: result.check.fit.kind, ...(input.via ? { source: "api_key", apiKeyId: input.via.apiKeyId } : {}), ...(input.next ? { placement: "next" } : {}) } }).catch(() => undefined);
    await tell(input.organizationId, "deploy_slot.booked", result.slot, { verdict: result.check.verdict, series: null }, result.envName);
    return { ok: true, slot: result.slot, check: result.check, reused: false };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/** The person who booked a slot, or an owner or admin, cancels it before it ends. Kept on the record. */
export async function cancelSlot(input: { organizationId: string; userId: string; canManage: boolean; slotId: string; now?: Date; via?: { apiKeyId: string }; series?: boolean }): Promise<{ ok: true; cancelled: number } | Fail> {
  const now = input.now ?? new Date();
  try {
    const row = await prisma.deploySlot.findFirst({ where: { id: input.slotId, organizationId: input.organizationId }, select: SLOT_SELECT });
    if (!row || row.status === "cancelled") return { ok: false, error: "slot_not_found", status: 404 };
    const own = row.bookedByUserId === input.userId;
    if (!own && !input.canManage) return { ok: false, error: "slot_not_yours", status: 403 };
    if (row.endsAt.getTime() <= now.getTime()) return { ok: false, error: "slot_already_over", status: 409 };
    const label = await personLabel(input.userId);
    if (input.series && row.seriesId) {
      // This slot and every later one of the train that hasn't started. Slots that already ran, or one
      // open right now that isn't the one pressed, stay. A slot handed to someone else is theirs now.
      const rest = await prisma.deploySlot.updateMany({
        where: { organizationId: input.organizationId, seriesId: row.seriesId, status: "booked", OR: [{ id: row.id }, { startsAt: { gt: now, gte: row.startsAt } }], ...(input.canManage ? {} : { bookedByUserId: input.userId }) },
        data: { status: "cancelled", cancelledAt: now, cancelledByUserId: input.userId, cancelledByLabel: label },
      });
      if (rest.count === 0) return { ok: false, error: "slot_not_found", status: 404 };
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.series_cancelled", subjectKind: "environment", subjectId: row.environmentId, summary: `${label} cancelled ${rest.count} repeating deploy slot${rest.count === 1 ? "" : "s"}${own ? "" : ` of ${row.bookedByLabel}`}: ${row.title}, from ${row.startsAt.toISOString()} on`, actorUserId: input.userId, detailJson: { seriesId: row.seriesId, fromSlotId: row.id, cancelled: rest.count } }).catch(() => undefined);
      await tell(input.organizationId, "deploy_slot.cancelled", toSlot(row), { cancelledBy: label, cancelled: rest.count });
      return { ok: true, cancelled: rest.count };
    }
    const updated = await prisma.deploySlot.updateMany({ where: { id: row.id, organizationId: input.organizationId, status: "booked" }, data: { status: "cancelled", cancelledAt: now, cancelledByUserId: input.userId, cancelledByLabel: label } });
    if (updated.count === 0) return { ok: false, error: "slot_not_found", status: 404 };
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.slot_cancelled", subjectKind: "environment", subjectId: row.environmentId, summary: `${own ? `${label} cancelled their deploy slot: ${row.title}` : `${label} cancelled ${row.bookedByLabel}'s deploy slot: ${row.title}`}${input.via ? " (with an API key)" : ""}`, actorUserId: input.userId, detailJson: { slotId: row.id, ...(input.via ? { source: "api_key", apiKeyId: input.via.apiKeyId } : {}) } }).catch(() => undefined);
    await tell(input.organizationId, "deploy_slot.cancelled", toSlot(row), { cancelledBy: label, cancelled: 1 });
    return { ok: true, cancelled: 1 };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/* ── Change, hand over, free early ────────────────────────────────── */

const lockEnv = (tx: { $queryRaw: typeof prisma.$queryRaw }, organizationId: string, environmentId: string) =>
  tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`deploy_calendar:${organizationId}:${environmentId}`}))`;

/** A slot a V19 change ticket booked follows its ticket: its time and owner aren't changed from the calendar. */
async function inTicket(organizationId: string, slotId: string): Promise<boolean> {
  const t = await prisma.v19ChangeTicket.findFirst({ where: { organizationId, deploySlotId: slotId }, select: { id: true } });
  return Boolean(t);
}

/**
 * Change a booked slot in place: what it's for, its repository, ref, note, and its time. The person who
 * has it, or an owner or admin. A new time is checked like a booking (change window, freeze, overlap
 * rule) under the environment's lock, leaving this slot itself out of the overlap check. The slot keeps
 * its id; the audit record keeps what it was.
 */
export async function changeSlot(input: { organizationId: string; userId: string; canManage: boolean; slotId: string; body: unknown; now?: Date; via?: { apiKeyId: string } }): Promise<{ ok: true; slot: CalendarSlot; check: SlotCheck | null; changed: string[] } | Fail> {
  const now = input.now ?? new Date();
  try {
    const found = await prisma.deploySlot.findFirst({ where: { id: input.slotId, organizationId: input.organizationId, status: "booked" }, select: SLOT_SELECT });
    if (!found) return { ok: false, error: "slot_not_found", status: 404 };
    if (found.bookedByUserId !== input.userId && !input.canManage) return { ok: false, error: "slot_not_yours", status: 403 };
    if (found.endsAt.getTime() <= now.getTime()) return { ok: false, error: "slot_already_over", status: 409 };
    if (await inTicket(input.organizationId, found.id)) return { ok: false, error: "slot_in_ticket", status: 409 };
    const result = await prisma.$transaction(async (tx) => {
      await lockEnv(tx, input.organizationId, found.environmentId);
      const row = await tx.deploySlot.findFirst({ where: { id: found.id, organizationId: input.organizationId, status: "booked" }, select: SLOT_SELECT });
      if (!row) return { ok: false as const, error: "slot_not_found", status: 404 };
      const before = toSlot(row);
      const parsed = parseSlotChange(input.body, before, now);
      if (!parsed.ok) return { ok: false as const, error: parsed.error, status: parsed.error === "slot_already_started" ? 409 : 400 };
      const { value: v, changed, started } = parsed.value;
      let check: SlotCheck | null = null;
      const env = await tx.environment.findFirst({ where: { id: row.environmentId, organizationId: input.organizationId }, select: { id: true, name: true, tier: true, changeWindowRuleJson: true, laneMode: true } });
      if (!env) return { ok: false as const, error: "environment_not_found", status: 404 };
      if (timeChanged(changed)) {
        const policy = parseCalendarPolicy(await tx.deployCalendarPolicy.findUnique({ where: { organizationId: input.organizationId } }));
        const near = await tx.deploySlot.findMany({ where: { organizationId: input.organizationId, environmentId: env.id, status: "booked", startsAt: { lt: v.endsAt }, endsAt: { gt: v.startsAt } }, take: 50, select: SLOT_SELECT });
        // A slot already open is judged from now on: its start is history.
        const from = started && now.getTime() > v.startsAt.getTime() ? now : v.startsAt;
        check = checkSlot({ environment: { id: env.id, name: env.name, tier: String(env.tier), changeWindowRuleJson: env.changeWindowRuleJson, laneMode: env.laneMode }, startsAt: from, endsAt: v.endsAt, slots: near.map(toSlot), policy, exceptId: row.id });
        if (check.verdict === "refuse") return { ok: false as const, error: check.refusal ?? "slot_gate_closed", status: 409 };
      }
      const saved = await tx.deploySlot.update({ where: { id: row.id }, data: { title: v.title, repositoryFullName: v.repositoryFullName, ref: v.ref, note: v.note, startsAt: v.startsAt, endsAt: v.endsAt }, select: SLOT_SELECT });
      return { ok: true as const, slot: toSlot(saved), before, check, changed, envName: env.name };
    });
    if (!result.ok) return result;
    const label = await personLabel(input.userId);
    const b = result.before;
    const moved = timeChanged(result.changed) ? `, ${b.startsAt} to ${b.endsAt} → ${result.slot.startsAt} to ${result.slot.endsAt}` : "";
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.slot_changed", subjectKind: "environment", subjectId: result.slot.environmentId, summary: `${label} changed ${b.bookedByUserId === input.userId ? "their" : `${b.bookedBy}'s`} deploy slot on ${result.envName}: ${result.slot.title} (${result.changed.join(", ")})${moved}${input.via ? " (with an API key)" : ""}`, actorUserId: input.userId, detailJson: { slotId: result.slot.id, changed: result.changed, before: { title: b.title, repositoryFullName: b.repositoryFullName ?? null, ref: b.ref ?? null, note: b.note ?? null, startsAt: b.startsAt, endsAt: b.endsAt }, verdict: result.check?.verdict ?? null, ...(input.via ? { source: "api_key", apiKeyId: input.via.apiKeyId } : {}) } }).catch(() => undefined);
    await tell(input.organizationId, "deploy_slot.changed", result.slot, { changed: result.changed, changedBy: label, verdict: result.check?.verdict ?? null }, result.envName);
    return { ok: true, slot: result.slot, check: result.check, changed: result.changed };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/**
 * Hand a slot to a teammate who will do the deploy. From then on it is their slot: the "needs a booked
 * slot" rule lets their deploy through, not the giver's. The receiver must be an accepted member.
 */
export async function handOverSlot(input: { organizationId: string; userId: string; canManage: boolean; slotId: string; toUserId: string; now?: Date }): Promise<{ ok: true; slot: CalendarSlot } | Fail> {
  const now = input.now ?? new Date();
  try {
    const row = await prisma.deploySlot.findFirst({ where: { id: input.slotId, organizationId: input.organizationId, status: "booked" }, select: SLOT_SELECT });
    if (!row) return { ok: false, error: "slot_not_found", status: 404 };
    if (row.bookedByUserId !== input.userId && !input.canManage) return { ok: false, error: "slot_not_yours", status: 403 };
    if (row.endsAt.getTime() <= now.getTime()) return { ok: false, error: "slot_already_over", status: 409 };
    if (row.bookedByUserId === input.toUserId) return { ok: false, error: "slot_same_person", status: 409 };
    if (await inTicket(input.organizationId, row.id)) return { ok: false, error: "slot_in_ticket", status: 409 };
    const member = await prisma.orgMembership.findFirst({ where: { organizationId: input.organizationId, userId: input.toUserId, acceptedAt: { not: null } }, select: { userId: true } });
    if (!member) return { ok: false, error: "slot_person_not_found", status: 404 };
    const [toLabel, byLabel] = await Promise.all([personLabel(input.toUserId), personLabel(input.userId)]);
    const updated = await prisma.deploySlot.updateMany({ where: { id: row.id, organizationId: input.organizationId, status: "booked", bookedByUserId: row.bookedByUserId }, data: { bookedByUserId: input.toUserId, bookedByLabel: toLabel } });
    if (updated.count === 0) return { ok: false, error: "slot_not_found", status: 404 };
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.slot_handed_over", subjectKind: "environment", subjectId: row.environmentId, summary: `${byLabel} handed ${row.bookedByUserId === input.userId ? "their" : `${row.bookedByLabel}'s`} deploy slot to ${toLabel}: ${row.title}, ${row.startsAt.toISOString()} to ${row.endsAt.toISOString()}`, actorUserId: input.userId, detailJson: { slotId: row.id, fromUserId: row.bookedByUserId, fromLabel: row.bookedByLabel, toUserId: input.toUserId } }).catch(() => undefined);
    const handed = { ...toSlot(row), bookedBy: toLabel, bookedByUserId: input.toUserId };
    await tell(input.organizationId, "deploy_slot.changed", handed, { changed: ["bookedBy"], changedBy: byLabel, verdict: null });
    return { ok: true, slot: handed };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/** Done early: end an open slot now, so the time left goes back to the team. The slot stays on the record. */
export async function freeSlot(input: { organizationId: string; userId: string; canManage: boolean; slotId: string; now?: Date; via?: { apiKeyId: string } }): Promise<{ ok: true; slot: CalendarSlot; freedMs: number } | Fail> {
  const now = input.now ?? new Date();
  try {
    const row = await prisma.deploySlot.findFirst({ where: { id: input.slotId, organizationId: input.organizationId, status: "booked" }, select: SLOT_SELECT });
    if (!row) return { ok: false, error: "slot_not_found", status: 404 };
    if (row.bookedByUserId !== input.userId && !input.canManage) return { ok: false, error: "slot_not_yours", status: 403 };
    if (row.endsAt.getTime() <= now.getTime()) return { ok: false, error: "slot_already_over", status: 409 };
    if (row.startsAt.getTime() > now.getTime()) return { ok: false, error: "slot_not_open", status: 409 };
    const updated = await prisma.deploySlot.updateMany({ where: { id: row.id, organizationId: input.organizationId, status: "booked", endsAt: row.endsAt }, data: { endsAt: now } });
    if (updated.count === 0) return { ok: false, error: "slot_not_found", status: 404 };
    const freedMs = row.endsAt.getTime() - now.getTime();
    const label = await personLabel(input.userId);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.slot_freed", subjectKind: "environment", subjectId: row.environmentId, summary: `${label} ended ${row.bookedByUserId === input.userId ? "their" : `${row.bookedByLabel}'s`} deploy slot early: ${row.title} (${Math.round(freedMs / 60_000)} min given back)${input.via ? " (with an API key)" : ""}`, actorUserId: input.userId, detailJson: { slotId: row.id, plannedEnd: row.endsAt.toISOString(), endedAt: now.toISOString(), ...(input.via ? { source: "api_key", apiKeyId: input.via.apiKeyId } : {}) } }).catch(() => undefined);
    const ended = { ...toSlot(row), endsAt: now.toISOString() };
    await tell(input.organizationId, "deploy_slot.changed", ended, { changed: ["endsAt"], changedBy: label, verdict: null, endedEarly: true });
    return { ok: true, slot: ended, freedMs };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/* ── Workspace rules ──────────────────────────────────────────────── */

export async function savePolicy(input: { organizationId: string; userId: string; canManage: boolean; policy: CalendarPolicy }): Promise<{ ok: true } | Fail> {
  if (!input.canManage) return { ok: false, error: "calendar_manage_required", status: 403 };
  try {
    const before = await readPolicy(input.organizationId);
    await prisma.deployCalendarPolicy.upsert({ where: { organizationId: input.organizationId }, create: { organizationId: input.organizationId, ...input.policy, updatedByUserId: input.userId }, update: { ...input.policy, updatedByUserId: input.userId } });
    const changes = (Object.keys(input.policy) as Array<keyof CalendarPolicy>).filter((k) => before[k] !== input.policy[k]).map((k) => `${k} ${before[k]} → ${input.policy[k]}`);
    if (changes.length) await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.policy_changed", subjectKind: "organization", subjectId: input.organizationId, summary: `Deploy calendar rules changed: ${changes.join(", ")}`, actorUserId: input.userId, detailJson: { before, after: input.policy } }).catch(() => undefined);
    return { ok: true };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/**
 * Owners and admins switch "needs a booked slot" on or off for one environment (the `slot-gate:on` tag,
 * so it shows wherever tags do and needs no new column). Audited; switching it off is a security alert,
 * like other rules that loosen what reaches an environment.
 */
export async function setSlotRule(input: { organizationId: string; userId: string; canManage: boolean; environmentId: string; required: boolean }): Promise<{ ok: true; changed: boolean } | Fail> {
  if (!input.canManage) return { ok: false, error: "calendar_manage_required", status: 403 };
  try {
    const env = await prisma.environment.findFirst({ where: { id: input.environmentId, organizationId: input.organizationId }, select: { id: true, name: true, tags: true } });
    if (!env) return { ok: false, error: "environment_not_found", status: 404 };
    if (slotGateEnabled(env.tags) === input.required) return { ok: true, changed: false };
    await prisma.environment.update({ where: { id: env.id }, data: { tags: withSlotGate(env.tags, input.required) } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId, kind: input.required ? "deploy_calendar.slot_rule_on" : "deploy_calendar.slot_rule_off", subjectKind: "environment", subjectId: env.id,
      summary: input.required ? `${env.name} now takes deploys only inside the deployer's own booked slot` : `${env.name} no longer needs a booked slot to deploy`,
      actorUserId: input.userId, detailJson: { environmentId: env.id, required: input.required },
    }).catch(() => undefined);
    return { ok: true, changed: true };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/* ── Subscription links ───────────────────────────────────────────── */

export const FEED_TOKEN_PREFIX = "v19cal_";
const FEED_TOKEN = /^v19cal_[A-Za-z0-9_-]{43}$/;
export const hashFeedToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new personal link, replacing (revoking) the caller's earlier one. The link is shown once. */
export async function createFeedLink(input: { organizationId: string; userId: string }): Promise<{ ok: true; token: string } | Fail> {
  try {
    const policy = await readPolicy(input.organizationId);
    if (policy.feeds === "off") return { ok: false, error: "calendar_feeds_off", status: 403 };
    const token = `${FEED_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
    const now = new Date();
    await prisma.$transaction([
      prisma.deployCalendarFeed.updateMany({ where: { organizationId: input.organizationId, userId: input.userId, revokedAt: null }, data: { revokedAt: now, revokedByUserId: input.userId } }),
      prisma.deployCalendarFeed.create({ data: { organizationId: input.organizationId, userId: input.userId, tokenHash: hashFeedToken(token) } }),
    ]);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.feed_created", subjectKind: "user", subjectId: input.userId, summary: `${await personLabel(input.userId)} made a calendar subscription link (any earlier link of theirs stopped working)`, actorUserId: input.userId }).catch(() => undefined);
    return { ok: true, token };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

/** Stop a link: your own, or (owners and admins) anyone's. */
export async function revokeFeedLink(input: { organizationId: string; userId: string; canManage: boolean; feedId?: string }): Promise<{ ok: true } | Fail> {
  try {
    const where = input.feedId ? { id: input.feedId, organizationId: input.organizationId, revokedAt: null } : { organizationId: input.organizationId, userId: input.userId, revokedAt: null };
    const rows = await prisma.deployCalendarFeed.findMany({ where, select: { id: true, userId: true } });
    if (rows.length === 0) return { ok: false, error: "feed_not_found", status: 404 };
    if (rows.some((r) => r.userId !== input.userId) && !input.canManage) return { ok: false, error: "feed_not_found", status: 404 };
    await prisma.deployCalendarFeed.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { revokedAt: new Date(), revokedByUserId: input.userId } });
    const own = rows.every((r) => r.userId === input.userId);
    const label = await personLabel(input.userId);
    const whose = own ? "their own" : `${await personLabel(rows[0].userId)}'s`;
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "deploy_calendar.feed_revoked", subjectKind: "user", subjectId: rows[0].userId, summary: `${label} stopped ${whose} calendar subscription link`, actorUserId: input.userId }).catch(() => undefined);
    return { ok: true };
  } catch {
    return { ok: false, error: "deploy_calendar_unavailable", status: 503 };
  }
}

export interface FeedLinkRow { id: string; person: string; createdAt: string; lastReadAt: string | null }
/** Every working link in the workspace, for owners and admins. */
export async function listFeedLinks(organizationId: string): Promise<FeedLinkRow[]> {
  const rows = await prisma.deployCalendarFeed.findMany({ where: { organizationId, revokedAt: null }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, userId: true, createdAt: true, lastReadAt: true } });
  const users = rows.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true, email: true } }) : [];
  const nameOf = new Map(users.map((u) => [u.id, u.name || u.email || "A member"]));
  return rows.map((r) => ({ id: r.id, person: nameOf.get(r.userId) ?? "A former member", createdAt: r.createdAt.toISOString(), lastReadAt: r.lastReadAt?.toISOString() ?? null }));
}

/**
 * What a subscribed calendar gets for a link, or null (unknown, revoked, owner left, or feeds off). The
 * same answer for every refusal, so a link can't be probed.
 */
export async function feedForToken(token: string, now = new Date()): Promise<{ workspaceName: string; detail: "full" | "busy"; environments: CalendarEnvironment[]; slots: CalendarSlot[]; freezes: ReturnType<typeof freezeSpans> } | null> {
  if (!FEED_TOKEN.test(token)) return null;
  const feed = await prisma.deployCalendarFeed.findUnique({ where: { tokenHash: hashFeedToken(token) }, select: { id: true, organizationId: true, userId: true, revokedAt: true, lastReadAt: true } });
  if (!feed || feed.revokedAt) return null;
  const member = await prisma.orgMembership.findFirst({ where: { organizationId: feed.organizationId, userId: feed.userId, acceptedAt: { not: null } }, select: { userId: true } });
  if (!member) return null;
  const policy = await readPolicy(feed.organizationId);
  if (policy.feeds === "off") return null;
  const org = await prisma.workspaceProfile.findUnique({ where: { organizationId: feed.organizationId }, select: { name: true } }).catch(() => null);
  const envs = await environments(feed.organizationId);
  const slotRows = await prisma.deploySlot.findMany({ where: { organizationId: feed.organizationId, endsAt: { gte: new Date(now.getTime() - FEED_DAYS_BACK * DAY) }, startsAt: { lte: new Date(now.getTime() + FEED_DAYS_AHEAD * DAY) } }, orderBy: { startsAt: "asc" }, take: ROW_LIMIT, select: SLOT_SELECT });
  // Busy stretches are worked out from today's rules; a few days back keeps this week's freezes visible.
  const freezes = freezeSpans(envs.slice(0, 20), new Date(now.getTime() - 3 * DAY), new Date(now.getTime() + FEED_FREEZE_DAYS_AHEAD * DAY));
  if (!feed.lastReadAt || now.getTime() - feed.lastReadAt.getTime() > 10 * 60_000) {
    await prisma.deployCalendarFeed.update({ where: { id: feed.id }, data: { lastReadAt: now } }).catch(() => undefined);
  }
  return { workspaceName: org?.name ?? "Workspace", detail: policy.feedDetail, environments: envs, slots: slotRows.map(toSlot), freezes };
}

/**
 * Booked slots on one environment that could matter for a deploy now: open now, or starting within the
 * day (so a refusal can say "yours hasn't opened yet"). Read by the slot rule and the lane order.
 * Returns null when they can't be read, so callers fail closed (gate) or fall back (lane order).
 */
export async function slotsNearNow(organizationId: string, environmentId: string, now = new Date()): Promise<CalendarSlot[] | null> {
  try {
    const rows = await prisma.deploySlot.findMany({
      where: { organizationId, environmentId, status: "booked", endsAt: { gt: now }, startsAt: { lt: new Date(now.getTime() + DAY) } },
      orderBy: { startsAt: "asc" }, take: 200, select: SLOT_SELECT,
    });
    return rows.map(toSlot);
  } catch {
    return null;
  }
}

/**
 * One environment's calendar as a pipeline reads it (/api/v1/deploy-slots): the environment by slug,
 * booked slots that haven't ended in the next `days`, and the workspace rules. "not_found" for an
 * unknown slug; null when it can't be read.
 */
export async function readEnvironmentSlots(organizationId: string, slug: string, now = new Date(), days = 7): Promise<{ environment: CalendarEnvironment & { slug: string }; slots: CalendarSlot[]; policy: CalendarPolicy } | "not_found" | null> {
  try {
    const env = await prisma.environment.findFirst({ where: { organizationId, slug }, select: { id: true, slug: true, name: true, tier: true, changeWindowRuleJson: true, laneMode: true, tags: true } });
    if (!env) return "not_found";
    const [rows, policy] = await Promise.all([
      prisma.deploySlot.findMany({ where: { organizationId, environmentId: env.id, status: "booked", endsAt: { gt: now }, startsAt: { lt: new Date(now.getTime() + Math.max(days, 1) * DAY) } }, orderBy: { startsAt: "asc" }, take: 500, select: SLOT_SELECT }),
      readPolicy(organizationId),
    ]);
    return {
      environment: { id: env.id, slug: env.slug, name: env.name, tier: String(env.tier), changeWindowRuleJson: env.changeWindowRuleJson, laneMode: env.laneMode, slotRequired: slotGateEnabled(env.tags) },
      slots: rows.map(toSlot), policy,
    };
  } catch {
    return null;
  }
}


/**
 * The slot rule for a run V19 doesn't start itself (a GitHub Actions run held by the protection rule,
 * or an agent's or outside tool's deploy on the Agent gateway). Lets it through when the environment
 * doesn't need a slot; otherwise only while an open slot covers it (`decideRunSlotGate`). Unreadable
 * means held (`deploy_slots_unavailable`), never let through.
 */
export async function runSlotGate(input: { organizationId: string; environmentId: string; repositoryFullName: string | null; personIds: readonly (string | null | undefined)[]; what: string; now?: Date }): Promise<RunSlotGateOutcome | { ok: false; error: "deploy_slots_unavailable"; message: string }> {
  const now = input.now ?? new Date();
  const unreadable = { ok: false as const, error: "deploy_slots_unavailable" as const, message: `V19 couldn't read the deploy calendar to check for a booked slot. ${input.what} waits until it can.` };
  let env: { id: string; name: string; tags: unknown } | null;
  try {
    env = await prisma.environment.findFirst({ where: { id: input.environmentId, organizationId: input.organizationId }, select: { id: true, name: true, tags: true } });
  } catch { return unreadable; }
  if (!env || !slotGateEnabled(env.tags)) return { ok: true, slotId: null };
  const slots = await slotsNearNow(input.organizationId, env.id, now);
  if (!slots) return unreadable;
  return decideRunSlotGate({ enabled: true, environmentId: env.id, environmentName: env.name, slots, repositoryFullName: input.repositoryFullName, personIds: input.personIds, what: input.what, now });
}

export { targetRepository as gatewayTargetRepository };

/**
 * Booked and cancelled slots on these environments that could match deploys sent between `from` and `to`, and which
 * environments need a slot now, for the release evidence pack. Not caught: an unreadable calendar must not read as
 * "deployed without a slot" inside a signed pack.
 */
export async function slotsForEvidence(organizationId: string, environmentIds: readonly string[], from: Date, to: Date): Promise<{ slots: CalendarSlot[]; slotRequired: Set<string> }> {
  if (!environmentIds.length) return { slots: [], slotRequired: new Set() };
  const [rows, envs] = await Promise.all([
    prisma.deploySlot.findMany({ where: { organizationId, environmentId: { in: [...environmentIds] }, startsAt: { lte: new Date(to.getTime() + 15 * 60_000) }, endsAt: { gte: new Date(from.getTime() - 2 * 60 * 60_000) } }, orderBy: { startsAt: "asc" }, take: 1000, select: SLOT_SELECT }),
    prisma.environment.findMany({ where: { organizationId, id: { in: [...environmentIds] } }, select: { id: true, tags: true } }),
  ]);
  return { slots: rows.map(toSlot), slotRequired: new Set(envs.filter((e) => slotGateEnabled(e.tags)).map((e) => e.id)) };
}
