/**
 * Deploy calendar round 4 — pipelines hold slots (/api/v1/deploy-slots). Pure kernel, no I/O.
 *
 * A CI pipeline or script with an API key books, reads and cancels slots in the name of the key's
 * owner, the same person its /api/v1/deployments calls act as. So a slot a pipeline books is exactly
 * the slot the "needs a booked slot" rule looks for when that pipeline deploys, and the same checks
 * apply as in the apps (change window, freeze, overlap rule, 5 min to 12 h, up to 90 days ahead).
 *
 * Three ways to say when: an exact time, "now", or "next" (the first time the booking would be clear:
 * inside the window, no freeze, no other slot). Booking again with the same title on the same
 * environment while the earlier slot is still ahead or open returns that slot, so a retried pipeline
 * step never books twice.
 */
import { EARLY_GRACE_MS, SLOT_MAX_MINUTES, SLOT_MIN_MINUTES, TITLE_MAX, type CalendarEnvironment, type CalendarSlot, type SlotCheck } from "./calendarKernel";
import { decideSlotGate, slotOpenAt } from "./slotGate";

const MINUTE = 60_000;
export const API_DEFAULT_MINUTES = 30;
/** How far ahead "next" looks for a clear time. */
export const NEXT_OPENING_DAYS = 14;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KEYS = new Set(["environment", "title", "startsAt", "endsAt", "minutes", "repository", "ref", "note"]);

export type ApiSlotPlacement =
  | { kind: "at"; startsAt: Date; endsAt: Date }
  | { kind: "next"; minutes: number };

export interface ApiSlotRequest {
  environment: string;
  title: string;
  repository: string | null;
  ref: string | null;
  note: string | null;
  placement: ApiSlotPlacement;
}

export type ApiSlotRequestError =
  | { error: "invalid_payload"; detail: string }
  | { error: "environment_required" };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Read a booking request. Times are ISO 8601 with an offset; `minutes` (5–720, default 30) is the
 * length when no `endsAt` is given. The calendar's own parser still checks title, repository, ref and
 * the time limits afterwards; this only turns the API's shape into one placement.
 */
export function parseApiSlotRequest(body: unknown, now: Date): { ok: true; value: ApiSlotRequest } | ({ ok: false } & ApiSlotRequestError) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "invalid_payload", detail: "Send a JSON object." };
  const b = body as Record<string, unknown>;
  const extra = Object.keys(b).filter((k) => !KEYS.has(k));
  if (extra.length) return { ok: false, error: "invalid_payload", detail: `Unknown field${extra.length > 1 ? "s" : ""}: ${extra.join(", ")}.` };
  const environment = str(b.environment);
  if (!environment) return { ok: false, error: "environment_required" };
  if (!SLUG.test(environment)) return { ok: false, error: "invalid_payload", detail: "environment is an environment slug, such as production." };
  const title = str(b.title);
  if (!title) return { ok: false, error: "invalid_payload", detail: "title says what you're deploying, such as api@3f2a91c." };
  if (title.length > TITLE_MAX) return { ok: false, error: "invalid_payload", detail: `title is at most ${TITLE_MAX} characters.` };
  for (const k of ["repository", "ref", "note"] as const) {
    if (b[k] !== undefined && typeof b[k] !== "string") return { ok: false, error: "invalid_payload", detail: `${k} is a string.` };
  }
  if (b.minutes !== undefined && b.endsAt !== undefined) return { ok: false, error: "invalid_payload", detail: "Send minutes or endsAt, not both." };
  let minutes = API_DEFAULT_MINUTES;
  if (b.minutes !== undefined) {
    if (typeof b.minutes !== "number" || !Number.isInteger(b.minutes) || b.minutes < SLOT_MIN_MINUTES || b.minutes > SLOT_MAX_MINUTES) {
      return { ok: false, error: "invalid_payload", detail: `minutes is a whole number from ${SLOT_MIN_MINUTES} to ${SLOT_MAX_MINUTES}.` };
    }
    minutes = b.minutes;
  }
  const rest = { environment, title, repository: str(b.repository) || null, ref: str(b.ref) || null, note: str(b.note) || null };
  const startsAt = b.startsAt === undefined ? "now" : b.startsAt;
  if (startsAt === "next") {
    if (b.endsAt !== undefined) return { ok: false, error: "invalid_payload", detail: "With startsAt \"next\", give minutes, not endsAt." };
    return { ok: true, value: { ...rest, placement: { kind: "next", minutes } } };
  }
  let start: number;
  if (startsAt === "now") start = now.getTime();
  else if (typeof startsAt === "string" && ISO.test(startsAt)) start = Date.parse(startsAt);
  else return { ok: false, error: "invalid_payload", detail: "startsAt is \"now\", \"next\" or an ISO 8601 time with an offset." };
  let end: number;
  if (b.endsAt !== undefined) {
    if (typeof b.endsAt !== "string" || !ISO.test(b.endsAt)) return { ok: false, error: "invalid_payload", detail: "endsAt is an ISO 8601 time with an offset." };
    end = Date.parse(b.endsAt);
  } else end = start + minutes * MINUTE;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { ok: false, error: "invalid_payload", detail: "startsAt or endsAt is not a real time." };
  return { ok: true, value: { ...rest, placement: { kind: "at", startsAt: new Date(start), endsAt: new Date(end) } } };
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

const CHANGE_KEYS = new Set(["title", "repository", "ref", "note", "startsAt", "endsAt", "minutes", "end"]);
export type ApiSlotChange = { kind: "end" } | { kind: "change"; body: Record<string, unknown> };

/**
 * PATCH /api/v1/deploy-slots/{id}: `{ end: "now" }` ends an open slot (the deploy is done; the time
 * left goes back), or any of title, repository, ref, note, startsAt and endsAt (or minutes, the new
 * length) change it in place. `null` clears repository, ref or note. The calendar's own parser checks
 * the limits afterwards.
 */
export function parseApiSlotChange(body: unknown): { ok: true; value: ApiSlotChange } | { ok: false; error: "invalid_payload"; detail: string } {
  const bad = (detail: string) => ({ ok: false as const, error: "invalid_payload" as const, detail });
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad("Send a JSON object.");
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b).filter((k) => b[k] !== undefined);
  const extra = keys.filter((k) => !CHANGE_KEYS.has(k));
  if (extra.length) return bad(`Unknown field${extra.length > 1 ? "s" : ""}: ${extra.join(", ")}.`);
  if (keys.length === 0) return bad("Send at least one field to change, or { \"end\": \"now\" }.");
  if (b.end !== undefined) {
    if (b.end !== "now" || keys.length > 1) return bad("To end an open slot send only { \"end\": \"now\" }.");
    return { ok: true, value: { kind: "end" } };
  }
  const out: Record<string, unknown> = {};
  if (b.title !== undefined) {
    if (typeof b.title !== "string" || !b.title.trim()) return bad("title says what you're deploying.");
    if (b.title.trim().length > TITLE_MAX) return bad(`title is at most ${TITLE_MAX} characters.`);
    out.title = b.title.trim();
  }
  for (const k of ["repository", "ref", "note"] as const) {
    if (b[k] === undefined) continue;
    if (b[k] !== null && typeof b[k] !== "string") return bad(`${k} is a string, or null to clear it.`);
    out[k === "repository" ? "repositoryFullName" : k] = b[k] === null ? null : (b[k] as string).trim();
  }
  if (b.minutes !== undefined && b.endsAt !== undefined) return bad("Send minutes or endsAt, not both.");
  for (const k of ["startsAt", "endsAt"] as const) {
    if (b[k] === undefined) continue;
    if (typeof b[k] !== "string" || !ISO.test(b[k] as string) || !Number.isFinite(Date.parse(b[k] as string))) return bad(`${k} is an ISO 8601 time with an offset.`);
    out[k] = new Date(Date.parse(b[k] as string)).toISOString();
  }
  if (b.minutes !== undefined) {
    if (typeof b.minutes !== "number" || !Number.isInteger(b.minutes) || b.minutes < SLOT_MIN_MINUTES || b.minutes > SLOT_MAX_MINUTES) return bad(`minutes is a whole number from ${SLOT_MIN_MINUTES} to ${SLOT_MAX_MINUTES}.`);
    out.minutes = b.minutes;
  }
  return { ok: true, value: { kind: "change", body: out } };
}

/**
 * The slot a retried request should get back instead of a second booking: the owner's own booked slot
 * on this environment with the same title that hasn't ended. The earliest one, so it's stable.
 */
export function retriedSlot(slots: readonly CalendarSlot[], input: { environmentId: string; ownerId: string; title: string; now: Date }): CalendarSlot | null {
  const t = input.now.getTime();
  const title = input.title.trim().toLowerCase();
  const same = slots.filter((s) => s.status === "booked" && s.environmentId === input.environmentId && s.bookedByUserId === input.ownerId
    && s.title.trim().toLowerCase() === title && Date.parse(s.endsAt) > t);
  same.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  return same[0] ?? null;
}

/** One slot as the API shows it. `opensAt` is when a deploy in it may start (15 minutes early). */
export interface ApiSlot {
  id: string; environment: string; title: string; repository: string | null; ref: string | null; note: string | null;
  startsAt: string; endsAt: string; opensAt: string; bookedBy: string; yours: boolean; openNow: boolean;
}

export function apiSlot(slot: CalendarSlot, environmentSlug: string, ownerId: string, now: Date): ApiSlot {
  return {
    id: slot.id, environment: environmentSlug, title: slot.title, repository: slot.repositoryFullName ?? null, ref: slot.ref ?? null, note: slot.note ?? null,
    startsAt: slot.startsAt, endsAt: slot.endsAt, opensAt: new Date(Date.parse(slot.startsAt) - EARLY_GRACE_MS).toISOString(),
    bookedBy: slot.bookedBy, yours: slot.bookedByUserId === ownerId, openNow: slotOpenAt(slot, slot.environmentId, now),
  };
}

/** What a booking's check means for the pipeline, in words; empty when clear. */
export function bookingWarnings(check: SlotCheck): string[] {
  const out: string[] = [];
  if (check.fit.kind === "closes_during") out.push(`The change window closes at ${check.fit.at}, part-way through this slot; a deploy after that is turned away.`);
  if (check.fit.kind === "frozen_during") out.push(`A freeze starts at ${check.fit.at} (${check.fit.reason}), part-way through this slot.`);
  if (check.overlaps.length) out.push(`It overlaps ${check.overlaps.length === 1 ? `${check.overlaps[0].bookedBy}'s slot` : `${check.overlaps.length} other slots`} on this environment.`);
  return out;
}

export interface SlotStanding {
  /** The environment needs the deployer's own open slot (slot-gate:on). */
  slotRequired: boolean;
  /** Would the slot rule let the key's owner deploy right now? Always true when the rule is off. */
  mayDeployNow: boolean;
  /** One sentence for the pipeline log. */
  message: string;
  yourOpenSlot: string | null;
  yourNextSlot: { id: string; opensAt: string } | null;
}

/**
 * Where the key's owner stands on one environment now, by the same decision the deploy makes. A
 * pipeline polls this to wait for its slot to open; it never says anything about the other gates.
 */
export function slotStanding(input: { environment: CalendarEnvironment; slots: readonly CalendarSlot[]; ownerId: string; now: Date }): SlotStanding {
  const required = input.environment.slotRequired === true;
  const decision = decideSlotGate({ enabled: true, environmentId: input.environment.id, environmentName: input.environment.name, slots: input.slots, userId: input.ownerId, now: input.now });
  const t = input.now.getTime();
  const later = input.slots
    .filter((s) => s.status === "booked" && s.environmentId === input.environment.id && s.bookedByUserId === input.ownerId && Date.parse(s.startsAt) - EARLY_GRACE_MS > t)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const yourNextSlot = later ? { id: later.id, opensAt: new Date(Date.parse(later.startsAt) - EARLY_GRACE_MS).toISOString() } : null;
  const yourOpenSlot = decision.ok ? decision.slotId : null;
  if (!required) {
    return { slotRequired: false, mayDeployNow: true, yourOpenSlot, yourNextSlot, message: `${input.environment.name} doesn't need a booked slot; a slot there is a plan the team can see.` };
  }
  if (decision.ok) return { slotRequired: true, mayDeployNow: true, yourOpenSlot, yourNextSlot, message: `Your slot on ${input.environment.name} is open, so the slot rule lets this deploy through. The other gates still decide.` };
  const apiMessage = later
    ? `${input.environment.name} takes deploys only in a booked slot. Yours opens at ${yourNextSlot!.opensAt}.`
    : decision.bookedBy
      ? `${input.environment.name} takes deploys only in a booked slot, and ${decision.bookedBy.label} has it until ${decision.bookedBy.endsAt}. Book your own time with POST /api/v1/deploy-slots.`
      : `${input.environment.name} takes deploys only in a booked slot, and this key's owner has none open. Book one with POST /api/v1/deploy-slots; startsAt "now" or "next" works.`;
  return { slotRequired: true, mayDeployNow: false, yourOpenSlot: null, yourNextSlot, message: apiMessage };
}
