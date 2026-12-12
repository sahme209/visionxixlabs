/**
 * Slot signals, the sweep: once a minute (with the deploy lanes, /api/cron/external-gates) V19 tells the
 * holder and the workspace's webhooks that a booked slot is open, and tells the webhooks about a slot
 * that ended with no deploy. Each is said once: the audit event (deploy_calendar.slot_opening |
 * slot_missed, subject = the slot) is written first and is the record that it was sent, so a broken
 * audit write can never become a message every minute. Best-effort throughout: a slot that can't be read
 * or sent never stops the others, and a slot is never called missed when deploys couldn't be read.
 * V19_SLOT_SIGNALS=off switches the sweep off.
 */
import "server-only";

import { Resend } from "resend";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { resendSendOptions } from "@/lib/email/resendSend";
import { EARLY_GRACE_MS, LATE_GRACE_MS, type CalendarSlot } from "./calendarKernel";
import { deploysSince, toSlot } from "./calendarStore";
import { slotGateEnabled } from "./slotGate";
import { MISSED_LOOKBACK_MS, emailOnOpening, missedSummary, openingEmail, openingSummary, slotSignalData, slotsMissed, slotsOpening } from "./slotSignals";

const HOUR = 3_600_000;
const SLOT_SELECT = { id: true, organizationId: true, environmentId: true, title: true, repositoryFullName: true, ref: true, note: true, startsAt: true, endsAt: true, bookedByLabel: true, bookedByUserId: true, status: true, cancelledAt: true, cancelledByLabel: true, createdAt: true, seriesId: true } as const;

export type SendSlotEmail = (to: string, email: { subject: string; text: string; html: string }) => Promise<boolean>;

const resendSend: SendSlotEmail = async (to, email) => {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return false;
  const result = await new Resend(key).emails.send({ from: process.env.RESEND_FROM_EMAIL || "V19 <onboarding@resend.dev>", to, subject: email.subject, text: email.text, html: email.html }, resendSendOptions());
  return !result.error;
};

function appOrigin(): string {
  try { if (process.env.NEXTAUTH_URL) return new URL(process.env.NEXTAUTH_URL).origin; } catch { /* default */ }
  return "https://visionxixlabs.com";
}

async function alreadySaid(kind: string, slots: Array<{ id: string; organizationId: string }>): Promise<Set<string>> {
  if (!slots.length) return new Set();
  const rows = await prisma.auditEvent.findMany({ where: { organizationId: { in: [...new Set(slots.map((s) => s.organizationId))] }, subjectKind: "deploy_slot", subjectId: { in: slots.map((s) => s.id) }, kind }, select: { subjectId: true } });
  return new Set(rows.map((r) => r.subjectId));
}

async function environmentsOf(ids: string[]): Promise<Map<string, { name: string; slotRequired: boolean }>> {
  const rows = ids.length ? await prisma.environment.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, tags: true } }) : [];
  return new Map(rows.map((e) => [e.id, { name: e.name, slotRequired: slotGateEnabled(e.tags) }]));
}

export interface SlotSignalSweep { opening: number; emailed: number; missed: number }

export async function sweepSlotSignals(now = new Date(), signal?: AbortSignal, send: SendSlotEmail = resendSend): Promise<SlotSignalSweep> {
  const out: SlotSignalSweep = { opening: 0, emailed: 0, missed: 0 };
  if (process.env.V19_SLOT_SIGNALS === "off") return out;
  const t = now.getTime();

  // Slots that are open now.
  try {
    const rows = await prisma.deploySlot.findMany({ where: { status: "booked", startsAt: { lte: new Date(t + EARLY_GRACE_MS), gte: new Date(t - 12 * HOUR) }, endsAt: { gt: now } }, orderBy: { startsAt: "asc" }, take: 300, select: SLOT_SELECT });
    const orgOf = new Map(rows.map((r) => [r.id, r.organizationId]));
    const open = slotsOpening(rows.map(toSlot), now);
    const said = await alreadySaid("deploy_calendar.slot_opening", open.map((s) => ({ id: s.id, organizationId: orgOf.get(s.id) ?? "" })));
    const fresh = open.filter((s) => !said.has(s.id));
    const envs = await environmentsOf([...new Set(fresh.map((s) => s.environmentId))]);
    for (const slot of fresh) {
      if (signal?.aborted) break;
      try {
        const organizationId = orgOf.get(slot.id);
        const env = envs.get(slot.environmentId);
        if (!organizationId || !env) continue;
        const recorded = await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "deploy_calendar.slot_opening", subjectKind: "deploy_slot", subjectId: slot.id, summary: openingSummary(slot, env.name), actorUserId: "system" }).catch(() => false);
        if (!recorded) continue;
        out.opening += 1;
        try { await dispatchWebhookEvent({ organizationId, eventKind: "deploy_slot.opening", data: slotSignalData(slot, env.name) }); } catch { /* best-effort */ }
        if (emailOnOpening(slot) && slot.bookedByUserId) {
          // Only someone still in the workspace, at an address they proved is theirs.
          const member = await prisma.orgMembership.findFirst({ where: { organizationId, userId: slot.bookedByUserId, acceptedAt: { not: null } }, select: { userId: true } });
          const user = member ? await prisma.user.findFirst({ where: { id: slot.bookedByUserId, emailVerifiedAt: { not: null } }, select: { email: true } }) : null;
          if (user?.email && (await send(user.email, openingEmail({ slot, environmentName: env.name, slotRequired: env.slotRequired, url: `${appOrigin()}/control/governance` })).catch(() => false))) out.emailed += 1;
        }
      } catch (err) {
        console.error("[deploy-calendar] could not announce slot", slot.id, err instanceof Error ? err.message : "error");
      }
    }
  } catch { /* best-effort: before the deploy calendar migration there are no slots */ }

  // Slots whose 2 hours of grace just ran out with no deploy.
  try {
    const from = new Date(t - LATE_GRACE_MS - MISSED_LOOKBACK_MS);
    const until = new Date(t - LATE_GRACE_MS);
    const ended = await prisma.deploySlot.findMany({ where: { status: "booked", endsAt: { gte: from, lt: until } }, orderBy: { endsAt: "asc" }, take: 300, select: { id: true, organizationId: true } });
    const said = await alreadySaid("deploy_calendar.slot_missed", ended);
    const orgs = [...new Set(ended.filter((r) => !said.has(r.id)).map((r) => r.organizationId))];
    for (const organizationId of orgs) {
      if (signal?.aborted) break;
      try {
        // Everything the calendar would match these slots against: a day of slots and deploys, so a
        // deploy that belongs to an earlier slot isn't counted for a later one.
        const since = new Date(from.getTime() - 24 * HOUR);
        const [slotRows, deploys] = await Promise.all([
          prisma.deploySlot.findMany({ where: { organizationId, endsAt: { gte: since }, startsAt: { lte: now } }, orderBy: { startsAt: "asc" }, take: 1000, select: SLOT_SELECT }),
          deploysSince(organizationId, since),
        ]);
        if (!deploys) continue;
        const wanted = new Set(ended.filter((r) => r.organizationId === organizationId && !said.has(r.id)).map((r) => r.id));
        const missed: CalendarSlot[] = slotsMissed(slotRows.map(toSlot), deploys, now).filter((s) => wanted.has(s.id));
        const envs = await environmentsOf([...new Set(missed.map((s) => s.environmentId))]);
        for (const slot of missed) {
          const env = envs.get(slot.environmentId);
          if (!env) continue;
          const recorded = await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "deploy_calendar.slot_missed", subjectKind: "deploy_slot", subjectId: slot.id, summary: missedSummary(slot, env.name), actorUserId: "system" }).catch(() => false);
          if (!recorded) continue;
          out.missed += 1;
          try { await dispatchWebhookEvent({ organizationId, eventKind: "deploy_slot.missed", data: slotSignalData(slot, env.name) }); } catch { /* best-effort */ }
        }
      } catch (err) {
        console.error("[deploy-calendar] could not check missed slots", organizationId, err instanceof Error ? err.message : "error");
      }
    }
  } catch { /* best-effort */ }
  return out;
}
