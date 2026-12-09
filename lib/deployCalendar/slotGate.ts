/**
 * Deploy calendar round 3 — "needs a booked slot". Pure kernel, no I/O.
 *
 * An environment tagged `slot-gate:on` takes a V19 deploy only from someone whose own booked slot on it
 * is open now (from 15 minutes before it starts to its end, the same span the calendar counts as on time).
 * Off by default: without the tag a slot stays a plan and never refuses a deploy. Rollbacks and the
 * audited emergency bypass are never held by it, like change windows.
 *
 * The same "open now" rule puts a slot holder ahead of everyone else waiting in a deploy lane (after
 * rollbacks): the person who booked the time gets the environment in it.
 */
import { EARLY_GRACE_MS, type CalendarSlot } from "./calendarKernel";

export const SLOT_GATE_TAG = "slot-gate:on";

export function slotGateEnabled(tags: unknown): boolean {
  return Array.isArray(tags) && tags.some((t) => typeof t === "string" && t.trim().toLowerCase() === SLOT_GATE_TAG);
}

/** The environment's tags with the slot rule switched on or off, everything else kept in order. */
export function withSlotGate(tags: unknown, on: boolean): string[] {
  const kept = (Array.isArray(tags) ? tags : []).filter((t): t is string => typeof t === "string" && t.trim().toLowerCase() !== SLOT_GATE_TAG);
  return on ? [...kept, SLOT_GATE_TAG] : kept;
}

type GateSlot = Pick<CalendarSlot, "id" | "environmentId" | "title" | "startsAt" | "endsAt" | "status" | "bookedBy" | "bookedByUserId">;

/** Booked, on this environment, and open at `now` (15 minutes early grace, up to its end). */
export function slotOpenAt(slot: GateSlot, environmentId: string, now: Date): boolean {
  if (slot.status !== "booked" || slot.environmentId !== environmentId) return false;
  const t = now.getTime();
  const start = Date.parse(slot.startsAt);
  const end = Date.parse(slot.endsAt);
  return Number.isFinite(start) && Number.isFinite(end) && start - EARLY_GRACE_MS <= t && t < end;
}

/** People whose own slot on this environment is open now. */
export function slotHolderIds(slots: readonly GateSlot[], environmentId: string, now: Date): Set<string> {
  const ids = new Set<string>();
  for (const s of slots) if (s.bookedByUserId && slotOpenAt(s, environmentId, now)) ids.add(s.bookedByUserId);
  return ids;
}

export type SlotGateOutcome =
  | { ok: true; slotId: string | null }
  | {
    ok: false;
    error: "deploy_slot_required";
    message: string;
    /** The caller's next own slot on this environment, if they have one booked later. */
    yourNextSlot?: { id: string; startsAt: string; endsAt: string };
    /** Someone else's slot open now. */
    bookedBy?: { label: string; endsAt: string };
  };

/**
 * May this person deploy to the environment now? With the rule off, always (slotId null). With it on,
 * only inside their own open slot; the refusal says what to do and carries the times so each app can
 * show them in the reader's own time zone.
 */
export function decideSlotGate(input: { enabled: boolean; environmentId: string; environmentName: string; slots: readonly GateSlot[]; userId: string; now: Date }): SlotGateOutcome {
  if (!input.enabled) return { ok: true, slotId: null };
  const t = input.now.getTime();
  const here = input.slots.filter((s) => s.status === "booked" && s.environmentId === input.environmentId)
    .slice().sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  const mine = here.filter((s) => s.bookedByUserId === input.userId);
  const myOpen = mine.find((s) => slotOpenAt(s, input.environmentId, input.now));
  if (myOpen) return { ok: true, slotId: myOpen.id };
  const name = input.environmentName;
  const later = mine.find((s) => Date.parse(s.startsAt) - EARLY_GRACE_MS > t);
  const othersOpen = here.find((s) => s.bookedByUserId !== input.userId && slotOpenAt(s, input.environmentId, input.now));
  const yourNextSlot = later ? { id: later.id, startsAt: later.startsAt, endsAt: later.endsAt } : undefined;
  const bookedBy = othersOpen ? { label: othersOpen.bookedBy, endsAt: othersOpen.endsAt } : undefined;
  let message: string;
  if (later) message = `${name} takes deploys only in a booked slot. Yours hasn't opened yet: it opens 15 minutes before it starts.`;
  else if (othersOpen) message = `${name} takes deploys only in a booked slot, and ${othersOpen.bookedBy} has it booked right now. Book your own time in Deployments → Calendar.`;
  else message = `${name} takes deploys only in a booked slot, and you have none open now. Book one in Deployments → Calendar; a slot can start right away.`;
  return { ok: false, error: "deploy_slot_required", message, ...(yourNextSlot ? { yourNextSlot } : {}), ...(bookedBy ? { bookedBy } : {}) };
}
