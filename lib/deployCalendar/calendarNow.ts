/**
 * "Right now" on the deploy calendar (pure): the few things about the calendar that matter in the next
 * hours, most urgent first, so the person sees them before the picture and the lists. Also the one line
 * the Deploy screen shows about an environment's slot. Everything is worked out from the slots, the
 * deploys and the gate's own rule at the moment given; nothing is stored, so nothing goes stale.
 */
import { freezesBetween, parseChangeWindowRule } from "../releaseops/environmentChangeWindow";
import {
  calendarTime, checkSentences, clockTime, LATE_GRACE_MS, reconcile, spanWords, upcomingSlots,
  type CalendarDeploy, type CalendarEnvironment, type CalendarPolicy, type CalendarSlot,
} from "./calendarKernel";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A deploy this long before a slot starts already counts for it (same as EARLY_GRACE_MS). */
const EARLY = 15 * MINUTE;
/** Booked slots starting within this long show in Right now. */
export const SOON_MS = 2 * HOUR;
/** A slot of yours the gate would now refuse shows in Right now when it starts within this long. */
export const REFUSE_AHEAD_MS = 7 * 24 * HOUR;
/** Freezes starting within this long show in Right now. */
export const FREEZE_AHEAD_MS = 24 * HOUR;
export const NOW_LIMIT = 5;

export type NowTone = "failed" | "attention" | "running" | "neutral";
export type NowAction = "deploy" | "move";
export interface NowItem {
  key: string;
  tone: NowTone;
  text: string;
  environmentId: string;
  mine: boolean;
  slotId?: string;
  /** "deploy": open Deploy with this environment; "move": find a new time for this slot. */
  action?: NowAction;
}

const RANK: Record<NowTone, number> = { failed: 0, attention: 1, running: 2, neutral: 3 };
const inWords = (ms: number) => (ms <= MINUTE ? "under a minute" : spanWords(ms));

export function calendarNow(input: {
  slots: readonly CalendarSlot[]; deploys: readonly CalendarDeploy[] | null; environments: readonly CalendarEnvironment[];
  policy: CalendarPolicy; meId: string; now: Date; timeZone?: string;
}): NowItem[] {
  const { slots, environments, meId, now, timeZone } = input;
  const t = now.getTime();
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  const isMine = (s: CalendarSlot) => Boolean(s.bookedByUserId) && s.bookedByUserId === meId;
  const items: Array<NowItem & { at: number }> = [];
  const shown = new Set<string>();

  // Your slots the gate would now refuse: a freeze or window change after booking.
  for (const u of upcomingSlots(slots, environments, input.policy, now)) {
    const start = Date.parse(u.slot.startsAt);
    if (!isMine(u.slot) || u.check.verdict !== "refuse" || start - t > REFUSE_AHEAD_MS) continue;
    const why = checkSentences(u.check, u.envName, new Date(Math.max(start, t)), timeZone)[0];
    items.push({ key: `refuse-${u.slot.id}`, tone: "failed", at: start, environmentId: u.slot.environmentId, mine: true, slotId: u.slot.id, action: "move",
      text: `Your slot for ${u.slot.title} on ${u.envName} ${start > t ? `in ${inWords(start - t)}` : "now"} falls where the gate would refuse the deploy. ${why}` });
    shown.add(u.slot.id);
  }

  const record = reconcile(slots, input.deploys ?? [], now);
  for (const r of record.slots) {
    const s = r.slot;
    if (shown.has(s.id)) continue;
    const env = envName.get(s.environmentId);
    if (!env) continue;
    const start = Date.parse(s.startsAt); const end = Date.parse(s.endsAt);
    const mine = isMine(s);
    if (r.outcome === "overdue" && mine) {
      items.push({ key: `overdue-${s.id}`, tone: "attention", at: end, environmentId: s.environmentId, mine, slotId: s.id, action: "deploy",
        text: `Your slot for ${s.title} on ${env} ended ${inWords(t - end)} ago with no deploy. Deploy in the next ${inWords(end + LATE_GRACE_MS - t)} and it counts as late; after that it counts as didn't happen.` });
    } else if (r.outcome === "now") {
      items.push({ key: `now-${s.id}`, tone: "running", at: start, environmentId: s.environmentId, mine, slotId: s.id, action: mine ? "deploy" : undefined,
        text: mine ? `Your slot for ${s.title} on ${env} is open for ${inWords(end - t)} more, until ${clockTime(s.endsAt, timeZone)}.`
          : `${s.bookedBy} has ${env} booked for ${s.title} until ${clockTime(s.endsAt, timeZone)}.` });
    } else if (r.outcome === "upcoming" && start - t <= SOON_MS) {
      items.push({ key: `soon-${s.id}`, tone: "neutral", at: start, environmentId: s.environmentId, mine, slotId: s.id, action: mine && start - t <= EARLY ? "deploy" : undefined,
        text: mine ? `Your slot for ${s.title} on ${env} starts in ${inWords(start - t)}, at ${clockTime(s.startsAt, timeZone)}.`
          : `${s.bookedBy} has ${env} booked from ${clockTime(s.startsAt, timeZone)} for ${s.title}, in ${inWords(start - t)}.` });
    }
  }

  // Freezes now and in the next day, one line per environment, at their exact times from the rule.
  for (const env of environments) {
    const rule = parseChangeWindowRule(env.changeWindowRuleJson);
    if (rule.kind !== "rule") continue;
    const spans = freezesBetween(rule.rule, t, FREEZE_AHEAD_MS / (24 * HOUR)).map((f) => ({ from: Date.parse(f.startUtc), to: Date.parse(f.endUtc), reason: f.reason }));
    const f = spans.find((x) => x.to > t && x.from < t + FREEZE_AHEAD_MS);
    if (!f) continue;
    // A freeze running on into another one: say when the environment is free again.
    let to = f.to;
    for (const next of spans) if (next.from <= to && next.to > to) to = next.to;
    const far = to - t > 7 * 24 * HOUR;
    items.push(f.from <= t
      ? { key: `frozen-${env.id}`, tone: "attention", at: t, environmentId: env.id, mine: false, text: `${env.name} is frozen${far ? "" : ` for ${inWords(to - t)} more, until ${to - t < 24 * HOUR ? clockTime(to, timeZone) : calendarTime(to, timeZone)}`}: ${f.reason}.` }
      : { key: `freeze-${env.id}`, tone: "neutral", at: f.from, environmentId: env.id, mine: false, text: `${env.name} freezes in ${inWords(f.from - t)}, at ${clockTime(f.from, timeZone)}: ${f.reason}.` });
  }

  return items
    .sort((a, b) => RANK[a.tone] - RANK[b.tone] || Number(b.mine) - Number(a.mine) || a.at - b.at || a.key.localeCompare(b.key))
    .slice(0, NOW_LIMIT)
    .map((item): NowItem => ({ key: item.key, tone: item.tone, text: item.text, environmentId: item.environmentId, mine: item.mine, ...(item.slotId ? { slotId: item.slotId } : {}), ...(item.action ? { action: item.action } : {}) }));
}

/**
 * One line for an environment on the Deploy screen: whose slot it is now, or the next one soon. With
 * `required` (the environment needs a booked slot, slot-gate:on) and no open slot of yours, the line says
 * the deploy will be refused and offers to book one (action "book"); otherwise it is never a refusal.
 */
export function slotLineFor(input: { environmentId: string; slots: readonly CalendarSlot[]; meId: string; now: Date; timeZone?: string; required?: boolean }): { tone: "running" | "attention" | "neutral" | "failed"; text: string; action?: "book" } | null {
  const t = input.now.getTime();
  const here = input.slots.filter((s) => s.status === "booked" && s.environmentId === input.environmentId && Date.parse(s.endsAt) > t)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const mine = (s: CalendarSlot) => Boolean(s.bookedByUserId) && s.bookedByUserId === input.meId;
  const open = here.filter((s) => Date.parse(s.startsAt) - EARLY <= t);
  const myOpen = open.find(mine);
  if (myOpen) return { tone: "running", text: `Your slot for ${myOpen.title} is open until ${clockTime(myOpen.endsAt, input.timeZone)}. A deploy now goes on the calendar as on time.` };
  if (input.required) {
    const myNext = here.find(mine);
    if (myNext) return { tone: "attention", text: `This environment takes deploys only in your own booked slot. Yours for ${myNext.title} opens at ${clockTime(Date.parse(myNext.startsAt) - EARLY, input.timeZone)}, 15 minutes before it starts.` };
    const other = open.find((s) => !mine(s));
    return { tone: "failed", action: "book", text: other
      ? `This environment takes deploys only in your own booked slot, and ${other.bookedBy} has it until ${clockTime(other.endsAt, input.timeZone)}. Book your own time to deploy.`
      : "This environment takes deploys only in your own booked slot, and you have none open. Book one; it can start now." };
  }
  if (open.length > 0) {
    const s = open[0];
    const more = open.length > 1 ? ` and ${open.length - 1} more` : "";
    return { tone: "attention", text: `${s.bookedBy} has this environment booked for ${s.title} until ${clockTime(s.endsAt, input.timeZone)}${more}. You can still deploy if the gate allows it; it shows on the calendar as without a slot.` };
  }
  const next = here.find((s) => Date.parse(s.startsAt) - t <= SOON_MS);
  if (next) return { tone: "neutral", text: `${mine(next) ? "Your slot" : `${next.bookedBy}'s slot`} for ${next.title} starts at ${clockTime(next.startsAt, input.timeZone)}, in ${inWords(Date.parse(next.startsAt) - t)}.` };
  return null;
}
