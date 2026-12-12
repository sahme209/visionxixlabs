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

type GateSlot = Pick<CalendarSlot, "id" | "environmentId" | "title" | "startsAt" | "endsAt" | "status" | "bookedBy" | "bookedByUserId"> & { repositoryFullName?: string | null };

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

/* ── Runs V19 doesn't start itself (round 5) ──────────────────────── */

const sameRepository = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/**
 * The open slot that covers a run nobody in V19 is deploying by hand: a GitHub Actions run held by the
 * V19 App's protection rule, or an agent's or outside tool's deploy approved on the Agent gateway. Such
 * a run has no deployer of its own, so it is covered by an open slot that names its repository, or by
 * the open slot of a person who answers for it (`personIds`: whoever approves it, or the API key's
 * owner). A slot that names a different repository covers nothing else, even when its owner approves.
 */
export function runSlotOpen(slots: readonly GateSlot[], environmentId: string, run: { repositoryFullName: string | null; personIds: readonly (string | null | undefined)[] }, now: Date): GateSlot | null {
  const people = new Set(run.personIds.filter((id): id is string => Boolean(id)));
  const open = slots.filter((s) => slotOpenAt(s, environmentId, now)).sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  return open.find((s) => sameRepository(s.repositoryFullName, run.repositoryFullName))
    ?? open.find((s) => Boolean(s.bookedByUserId && people.has(s.bookedByUserId)) && (!s.repositoryFullName || !run.repositoryFullName || sameRepository(s.repositoryFullName, run.repositoryFullName)))
    ?? null;
}

export type RunSlotGateOutcome =
  | { ok: true; slotId: string | null }
  | { ok: false; error: "deploy_slot_required"; message: string; bookedBy?: { label: string; endsAt: string } };

/**
 * May this run go to the environment now? With the rule off, always. With it on, only while a slot
 * that covers it is open (see `runSlotOpen`). `what` names the run for the reader ("This GitHub run").
 * The run is never failed for it: callers hold it and ask again, so it goes as soon as a slot opens.
 */
export function decideRunSlotGate(input: { enabled: boolean; environmentId: string; environmentName: string; slots: readonly GateSlot[]; repositoryFullName: string | null; personIds: readonly (string | null | undefined)[]; what: string; now: Date }): RunSlotGateOutcome {
  if (!input.enabled) return { ok: true, slotId: null };
  const covering = runSlotOpen(input.slots, input.environmentId, input, input.now);
  if (covering) return { ok: true, slotId: covering.id };
  const other = input.slots.filter((s) => slotOpenAt(s, input.environmentId, input.now)).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const forWhat = input.repositoryFullName ? `a slot that names ${input.repositoryFullName}` : "a slot";
  const message = other
    ? `${input.environmentName} takes deploys only in a booked slot, and ${other.bookedBy} has it booked right now${other.repositoryFullName ? ` for ${other.repositoryFullName}` : ""}. ${input.what} waits until ${forWhat} is open.`
    : `${input.environmentName} takes deploys only in a booked slot, and none that covers this is open now. ${input.what} waits: book ${forWhat} in Deployments → Calendar and it goes on by itself.`;
  return { ok: false, error: "deploy_slot_required", message, ...(other ? { bookedBy: { label: other.bookedBy, endsAt: other.endsAt } } : {}) };
}
