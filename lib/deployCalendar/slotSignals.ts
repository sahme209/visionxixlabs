/**
 * Slot signals (pure): which booked slots to tell people and tools about, and in what words.
 *
 *   deploy_slot.booked | changed | cancelled   as it happens (calendarStore)
 *   deploy_slot.opening                        once, when the slot opens (15 minutes before it starts)
 *   deploy_slot.missed                         once, when a slot ended and no deploy went out in it or
 *                                              in the 2 hours after
 *
 * The person who holds the slot also gets one email when it opens, unless a pipeline booked it or it was
 * booked so close to its start that they already know. No runtime imports.
 */
import { EARLY_GRACE_MS, LATE_GRACE_MS, reconcile, type CalendarDeploy, type CalendarSlot } from "./calendarKernel";

const MINUTE = 60_000;
/** A slot booked less than this before it opens gets no email: the person just booked it. */
export const JUST_BOOKED_MS = 30 * MINUTE;
/** How far back the sweep looks for a missed slot, so a first run never reports old history. */
export const MISSED_LOOKBACK_MS = 6 * 60 * MINUTE;

export type SlotSignalKind = "deploy_slot.booked" | "deploy_slot.changed" | "deploy_slot.cancelled" | "deploy_slot.opening" | "deploy_slot.missed";

/** Slots that are open now (from 15 minutes before the start to the end) and not cancelled. */
export function slotsOpening(slots: readonly CalendarSlot[], now: Date): CalendarSlot[] {
  const t = now.getTime();
  return slots.filter((s) => s.status === "booked" && t >= Date.parse(s.startsAt) - EARLY_GRACE_MS && t < Date.parse(s.endsAt));
}

/** A pipeline's slot is booked as "Person (API key name)": its owner asked for no email. */
export function bookedByPipeline(slot: Pick<CalendarSlot, "bookedBy">): boolean {
  return /\(API key[^)]*\)$/.test(slot.bookedBy);
}

/** Whether the holder gets the "your slot is open" email: a person's slot, booked well before it opens. */
export function emailOnOpening(slot: CalendarSlot): boolean {
  if (!slot.bookedByUserId || bookedByPipeline(slot)) return false;
  return Date.parse(slot.createdAt) <= Date.parse(slot.startsAt) - EARLY_GRACE_MS - JUST_BOOKED_MS;
}

/**
 * Slots that just became "didn't happen": the same matching the calendar shows (reconcile), kept to the
 * ones whose 2-hour late window closed within the lookback. `deploys` must be every deploy the calendar
 * would read for these slots; when they couldn't be read the caller must not ask.
 */
export function slotsMissed(slots: readonly CalendarSlot[], deploys: readonly CalendarDeploy[], now: Date): CalendarSlot[] {
  const t = now.getTime();
  return reconcile(slots, deploys, now).slots
    .filter((r) => r.outcome === "missed")
    .map((r) => r.slot)
    .filter((s) => t - (Date.parse(s.endsAt) + LATE_GRACE_MS) <= MISSED_LOOKBACK_MS);
}

/** What every deploy_slot.* webhook carries about the slot. Never the note (free text people write). */
export function slotSignalData(slot: CalendarSlot, environmentName: string): Record<string, unknown> {
  return {
    slotId: slot.id, environmentId: slot.environmentId, environment: environmentName, title: slot.title,
    repositoryFullName: slot.repositoryFullName, ref: slot.ref, startsAt: slot.startsAt, endsAt: slot.endsAt,
    opensAt: new Date(Date.parse(slot.startsAt) - EARLY_GRACE_MS).toISOString(), bookedBy: slot.bookedBy, seriesId: slot.seriesId ?? null,
  };
}

const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function openingSummary(slot: CalendarSlot, environmentName: string): string {
  return `${slot.bookedBy}'s slot "${slot.title}" on ${environmentName} is open: it starts ${utc(slot.startsAt)} and ends ${utc(slot.endsAt)}.`;
}

export function missedSummary(slot: CalendarSlot, environmentName: string): string {
  return `${slot.bookedBy}'s slot "${slot.title}" on ${environmentName} (${utc(slot.startsAt)} to ${utc(slot.endsAt)}) ended and no deploy went out in it or in the 2 hours after.`;
}

/** The one email the holder gets when their slot opens. */
export function openingEmail(input: { slot: CalendarSlot; environmentName: string; slotRequired: boolean; url: string }): { subject: string; text: string; html: string } {
  const { slot, environmentName } = input;
  const subject = `Your deploy slot on ${environmentName} is open`;
  const lines = [
    `Your slot "${slot.title}" on ${environmentName} is open now. It starts ${utc(slot.startsAt)} and ends ${utc(slot.endsAt)}.`,
    input.slotRequired
      ? `${environmentName} needs a booked slot, so this is when your deploy can go out. The other checks still decide.`
      : "A slot is a plan, not a permission: the usual checks still decide when you deploy.",
    "Not deploying after all? Change the slot or cancel it so the time is free for someone else.",
  ];
  const text = `${lines.join("\n\n")}\n\nOpen the deploy calendar: ${input.url}\n\nV19 sends this once per slot, to the person who holds it.`;
  const html = `${lines.map((l) => `<p>${esc(l)}</p>`).join("")}<p><a href="${esc(input.url)}">Open the deploy calendar</a></p><p style="color:#666;font-size:12px">V19 sends this once per slot, to the person who holds it.</p>`;
  return { subject, text, html };
}
