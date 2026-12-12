/**
 * Pure rules for asking the V19 Agent in chat to book a deploy slot ("hold production for the ledger
 * release tomorrow at 14:00", "find me 30 minutes on staging"). The Agent's tool `offer_deploy_slot` only
 * finds the environment and checks the time with the calendar's own checkSlot: it returns an offer, the
 * desktop shows it as a card, and only the person's press on "Book it" books the slot, through the same
 * route as Deployments → Calendar (checked again there under the environment's lock). So nothing the model
 * writes can book or move a slot by itself. No runtime imports.
 */
import {
  BOOK_AHEAD_DAYS, SLOT_MAX_MINUTES, SLOT_MIN_MINUTES, TITLE_MAX, checkSentences, checkSlot, suggestOpenings,
  type CalendarEnvironment, type CalendarPolicy, type CalendarSlot,
} from "./calendarKernel";

export const SLOT_OFFER_TOOL = "offer_deploy_slot";
const MINUTE = 60_000;
const DEFAULT_MINUTES = 30;
/** How far ahead "next" looks for a clear time, like the pipeline API. */
const NEXT_DAYS = 14;

export interface SlotOfferArgs { environment: string; title: string; when: "now" | "next" | Date; minutes: number; repository: string | null }

/** Pure: read the model's arguments. */
export function parseSlotOfferArgs(args: Record<string, unknown>, now: Date): { ok: true; value: SlotOfferArgs } | { ok: false; error: string } {
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const environment = text(args.environment, 120);
  if (!environment) return { ok: false, error: "environment_required" };
  const title = text(args.title, TITLE_MAX);
  if (!title) return { ok: false, error: "title_required" };
  const minutes = args.minutes === undefined ? DEFAULT_MINUTES : args.minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < SLOT_MIN_MINUTES || minutes > SLOT_MAX_MINUTES) return { ok: false, error: "invalid_minutes" };
  const repository = text(args.repository, 200) || null;
  if (repository && !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository)) return { ok: false, error: "invalid_repository" };
  const raw = args.startsAt === undefined ? "next" : args.startsAt;
  let when: SlotOfferArgs["when"];
  if (raw === "now" || raw === "next") when = raw;
  else if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(raw.trim())) {
    const d = new Date(raw.trim());
    if (Number.isNaN(d.getTime())) return { ok: false, error: "invalid_start" };
    if (d.getTime() < now.getTime() - 5 * MINUTE) return { ok: false, error: "slot_in_past" };
    if (d.getTime() > now.getTime() + BOOK_AHEAD_DAYS * 86_400_000) return { ok: false, error: "slot_too_far_ahead" };
    when = d;
  } else return { ok: false, error: "invalid_start" };
  return { ok: true, value: { environment, title, when, minutes, repository } };
}

/** Pure: the environment the person named, by slug-like name match. Exactly one or none. */
export function findEnvironment(envs: readonly CalendarEnvironment[], name: string): CalendarEnvironment | CalendarEnvironment[] | null {
  const want = name.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const exact = envs.filter((e) => e.name.toLowerCase().replace(/[^a-z0-9]+/g, "") === want);
  if (exact.length === 1) return exact[0];
  const partial = envs.filter((e) => e.name.toLowerCase().replace(/[^a-z0-9]+/g, "").includes(want));
  if (partial.length === 1) return partial[0];
  return partial.length > 1 ? partial : null;
}

export type SlotOffer =
  | { kind: "deploy_slot_offer"; environmentId: string; environment: string; title: string; repositoryFullName: string | null; startsAt: string; endsAt: string; verdict: "clear" | "warn"; warnings: string[]; slotRequired: boolean; message: string }
  | { kind: "deploy_slot_refused"; reason: string; message: string; openings?: Array<{ startsAt: string; endsAt: string }>; environments?: string[] };

const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** Pure: the offer for these arguments, checked the way the booking checks it. */
export function buildSlotOffer(input: { args: SlotOfferArgs; environments: readonly CalendarEnvironment[]; slots: readonly CalendarSlot[]; policy: CalendarPolicy; now: Date }): SlotOffer {
  const { args, now } = input;
  const found = findEnvironment(input.environments, args.environment);
  if (!found) return { kind: "deploy_slot_refused", reason: "environment_not_found", message: `There is no environment called "${args.environment}" in this workspace.`, environments: input.environments.map((e) => e.name) };
  if (Array.isArray(found)) return { kind: "deploy_slot_refused", reason: "environment_ambiguous", message: `"${args.environment}" fits more than one environment. Ask which one.`, environments: found.map((e) => e.name) };
  const env = found;
  const len = args.minutes * MINUTE;
  const slots = input.slots.filter((s) => s.environmentId === env.id && s.status === "booked");
  let start: Date;
  if (args.when === "next") {
    const first = suggestOpenings({ environment: env, minutes: args.minutes, from: now, slots, policy: input.policy, limit: 1, days: NEXT_DAYS })[0];
    if (!first) return { kind: "deploy_slot_refused", reason: "slot_no_opening", message: `${env.name} has no clear ${args.minutes} minutes in the next ${NEXT_DAYS} days.` };
    start = new Date(first.startsAt);
  } else start = args.when === "now" ? now : args.when;
  const end = new Date(start.getTime() + len);
  const check = checkSlot({ environment: env, startsAt: start, endsAt: end, slots, policy: input.policy });
  const sentences = checkSentences(check, env.name, start);
  if (check.verdict === "refuse") {
    const openings = suggestOpenings({ environment: env, minutes: args.minutes, from: now, slots, policy: input.policy, limit: 3, days: NEXT_DAYS });
    return { kind: "deploy_slot_refused", reason: check.refusal ?? "slot_gate_closed", message: sentences[0] ?? `${env.name} can't take a slot then.`, openings };
  }
  return {
    kind: "deploy_slot_offer", environmentId: env.id, environment: env.name, title: args.title, repositoryFullName: args.repository,
    startsAt: start.toISOString(), endsAt: end.toISOString(), verdict: check.verdict, warnings: check.verdict === "warn" ? sentences.filter((w) => !w.startsWith("Inside ")) : [], slotRequired: env.slotRequired === true,
    message: `Ready to book "${args.title}" on ${env.name}, ${utc(start.toISOString())} to ${utc(end.toISOString())}. Nothing is booked until the person presses Book it on the card.`,
  };
}

/** Pure: a stored tool result read back as an offer, or null. */
export function readSlotOffer(result: unknown): Extract<SlotOffer, { kind: "deploy_slot_offer" }> | null {
  const r = (result && typeof result === "object" && "result" in (result as Record<string, unknown>) ? (result as { result: unknown }).result : result) as Record<string, unknown> | null;
  if (!r || r.kind !== "deploy_slot_offer") return null;
  const str = (v: unknown) => typeof v === "string" && v.length > 0;
  if (!str(r.environmentId) || !str(r.environment) || !str(r.title) || !str(r.startsAt) || !str(r.endsAt)) return null;
  if (Number.isNaN(Date.parse(r.startsAt as string)) || Number.isNaN(Date.parse(r.endsAt as string))) return null;
  return {
    kind: "deploy_slot_offer", environmentId: r.environmentId as string, environment: r.environment as string, title: (r.title as string).slice(0, TITLE_MAX),
    repositoryFullName: typeof r.repositoryFullName === "string" ? r.repositoryFullName : null, startsAt: r.startsAt as string, endsAt: r.endsAt as string,
    verdict: r.verdict === "warn" ? "warn" : "clear", warnings: Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === "string").slice(0, 5) : [],
    slotRequired: r.slotRequired === true, message: typeof r.message === "string" ? r.message : "",
  };
}
