/**
 * Deploy calendar (pure). A team books a slot to deploy to one environment; V19 checks the slot against
 * the release gate's own change window rule (evaluateChangeWindow, the same decision the gate makes), and
 * against the other booked slots on that environment, when it is booked and every time it is read. After
 * the slot, it is reconciled with the deploys that really went out: on time, late, or didn't happen, and
 * deploys that went out without a slot. No I/O, no clock of its own.
 *
 * A slot is a plan, not a permission: the release gate still decides when the deploy is sent.
 */
import { evaluateChangeWindow, parseChangeWindowRule } from "../releaseops/environmentChangeWindow";

export const SLOT_MIN_MINUTES = 5;
export const SLOT_MAX_MINUTES = 12 * 60;
export const BOOK_AHEAD_DAYS = 90;
export const TITLE_MAX = 120;
export const NOTE_MAX = 500;
/** A deploy this long before a slot starts still counts as the slot's deploy. */
export const EARLY_GRACE_MS = 15 * 60_000;
/** A deploy up to this long after a slot ends counts as late; after that the slot didn't happen. */
export const LATE_GRACE_MS = 2 * 60 * 60_000;
/** How finely a slot is checked against the window rule. */
export const FIT_STEP_MS = 5 * 60_000;
const MINUTE = 60_000;
const DAY = 86_400_000;

export interface CalendarEnvironment {
  id: string; name: string; tier?: string; changeWindowRuleJson: unknown; laneMode?: string;
  /** "Needs a booked slot" (slot-gate:on): deploys here go out only inside the deployer's own open slot. */
  slotRequired?: boolean;
}
export interface CalendarSlot {
  id: string; environmentId: string; title: string;
  repositoryFullName?: string | null; ref?: string | null; note?: string | null;
  startsAt: string; endsAt: string;
  bookedBy: string; bookedByUserId?: string | null;
  status: "booked" | "cancelled";
  cancelledAt?: string | null; cancelledBy?: string | null;
  createdAt: string;
  /** Set on every slot of a repeating booking (a release train), so the rest can be cancelled together. */
  seriesId?: string | null;
}
/** A deploy that finished successfully. `startedAt` is when it was sent; `at` when it finished. */
/**
 * A deploy that went out. `via` is set for deploys V19 didn't start itself: "GitHub Actions", the outside
 * tool's name (Azure DevOps, GitLab, Harness, Octopus Deploy) or "Agent gateway". Missing for V19 deploys.
 */
export interface CalendarDeploy { id: string; environmentId: string; at: string; startedAt?: string; repositoryFullName?: string; by?: string; via?: string }

/** Two records of one deploy: same environment and repository, sent within this long of each other. */
export const SAME_DEPLOY_MS = 10 * 60_000;

/**
 * V19's own deploy runs together with the deploys it saw go out another way. One deploy can leave two
 * records (a pipeline that asks the Agent gateway and is then held by the protection rule; a V19 deploy
 * whose workflow run GitHub also reports), so an outside record is dropped when a record already kept
 * has the same environment and repository within ten minutes. V19's own runs are always kept.
 */
export function mergeDeploys(own: readonly CalendarDeploy[], outside: readonly CalendarDeploy[]): CalendarDeploy[] {
  const kept = [...own];
  const when = (d: CalendarDeploy) => Date.parse(d.startedAt ?? d.at);
  const ordered = [...outside].sort((a, b) => when(a) - when(b) || a.id.localeCompare(b.id));
  for (const d of ordered) {
    const repo = d.repositoryFullName?.toLowerCase();
    const twin = kept.some((k) => k.environmentId === d.environmentId && Boolean(repo) && k.repositoryFullName?.toLowerCase() === repo && (Math.abs(when(k) - when(d)) <= SAME_DEPLOY_MS || Math.abs(Date.parse(k.at) - Date.parse(d.at)) <= SAME_DEPLOY_MS));
    if (!twin) kept.push(d);
  }
  return kept;
}

export type FeedsSetting = "on" | "off";
export type FeedDetail = "full" | "busy";
export type OverlapRule = "warn" | "refuse";
export interface CalendarPolicy { feeds: FeedsSetting; feedDetail: FeedDetail; overlap: OverlapRule }
export const DEFAULT_CALENDAR_POLICY: CalendarPolicy = { feeds: "on", feedDetail: "full", overlap: "warn" };

export function parseCalendarPolicy(row: { feeds?: unknown; feedDetail?: unknown; overlap?: unknown } | null | undefined): CalendarPolicy {
  return {
    feeds: row?.feeds === "off" ? "off" : "on",
    feedDetail: row?.feedDetail === "busy" ? "busy" : "full",
    overlap: row?.overlap === "refuse" ? "refuse" : "warn",
  };
}

/** A policy change from a form: only known values, or null. */
export function parsePolicyChange(body: unknown): CalendarPolicy | null {
  const b = body && typeof body === "object" ? body as Record<string, unknown> : null;
  if (!b) return null;
  if (b.feeds !== "on" && b.feeds !== "off") return null;
  if (b.feedDetail !== "full" && b.feedDetail !== "busy") return null;
  if (b.overlap !== "warn" && b.overlap !== "refuse") return null;
  return { feeds: b.feeds, feedDetail: b.feedDetail, overlap: b.overlap };
}

/* ── Booking input ────────────────────────────────────────────────── */

export type SlotInputError =
  | "slot_title_required" | "slot_time_invalid" | "slot_in_past" | "slot_too_short" | "slot_too_long"
  | "slot_too_far_ahead" | "slot_repository_invalid" | "slot_ref_invalid" | "environment_not_found";
export interface SlotInput { environmentId: string; title: string; repositoryFullName: string | null; ref: string | null; note: string | null; startsAt: Date; endsAt: Date }

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const REF = /^[A-Za-z0-9_./@+-]{1,200}$/;
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

export function parseSlotInput(body: unknown, now: Date): { ok: true; value: SlotInput } | { ok: false; error: SlotInputError } {
  const b = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (typeof b.environmentId !== "string" || !ID.test(b.environmentId)) return { ok: false, error: "environment_not_found" };
  const title = clean(b.title, TITLE_MAX);
  if (!title) return { ok: false, error: "slot_title_required" };
  const repo = clean(b.repositoryFullName, 201);
  if (repo && !REPO.test(repo)) return { ok: false, error: "slot_repository_invalid" };
  const ref = clean(b.ref, 200);
  if (ref && !REF.test(ref)) return { ok: false, error: "slot_ref_invalid" };
  const note = clean(b.note, NOTE_MAX);
  const start = typeof b.startsAt === "string" ? Date.parse(b.startsAt) : NaN;
  const end = typeof b.endsAt === "string" ? Date.parse(b.endsAt) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { ok: false, error: "slot_time_invalid" };
  // A minute of slack for a form filled in at the turn of a minute.
  if (start < now.getTime() - MINUTE) return { ok: false, error: "slot_in_past" };
  if (end - start < SLOT_MIN_MINUTES * MINUTE) return { ok: false, error: "slot_too_short" };
  if (end - start > SLOT_MAX_MINUTES * MINUTE) return { ok: false, error: "slot_too_long" };
  if (start > now.getTime() + BOOK_AHEAD_DAYS * DAY) return { ok: false, error: "slot_too_far_ahead" };
  return { ok: true, value: { environmentId: b.environmentId, title, repositoryFullName: repo || null, ref: ref || null, note: note || null, startsAt: new Date(start), endsAt: new Date(end) } };
}

/* ── Fit with the release gate ────────────────────────────────────── */

export type GateFit =
  | { kind: "fits" }
  | { kind: "closes_during"; at: string }
  | { kind: "frozen_during"; at: string; reason: string }
  | { kind: "closed_at_start"; nextOpen: string | null }
  | { kind: "frozen_at_start"; reason: string; endsAt: string }
  | { kind: "unreadable" };

/** What the release gate would say across the slot: the same decision the gate makes, sampled every 5 minutes. */
export function slotGateFit(ruleJson: unknown, startsAt: Date, endsAt: Date): GateFit {
  const rule = parseChangeWindowRule(ruleJson);
  if (rule.kind === "unreadable") return { kind: "unreadable" };
  const first = evaluateChangeWindow(rule, startsAt);
  if (!first.open) {
    return first.reason === "freeze"
      ? { kind: "frozen_at_start", reason: first.freezeReason, endsAt: first.freezeEndsAt }
      : { kind: "closed_at_start", nextOpen: first.nextOpen?.startUtc ?? null };
  }
  for (let t = startsAt.getTime() + FIT_STEP_MS; t < endsAt.getTime(); t += FIT_STEP_MS) {
    const d = evaluateChangeWindow(rule, new Date(t));
    if (!d.open) return d.reason === "freeze" ? { kind: "frozen_during", at: new Date(t).toISOString(), reason: d.freezeReason } : { kind: "closes_during", at: new Date(t).toISOString() };
  }
  return { kind: "fits" };
}

const overlapsSpan = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;

/** Other booked slots on the same environment whose time overlaps this one. */
export function overlappingSlots(environmentId: string, startsAt: Date, endsAt: Date, slots: readonly CalendarSlot[], exceptId?: string): CalendarSlot[] {
  return slots.filter((s) => s.status === "booked" && s.environmentId === environmentId && s.id !== exceptId
    && overlapsSpan(startsAt.getTime(), endsAt.getTime(), Date.parse(s.startsAt), Date.parse(s.endsAt)))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export type SlotRefusal = "slot_gate_closed" | "slot_frozen" | "slot_rule_unreadable" | "slot_overlaps";
export interface SlotCheck { verdict: "clear" | "warn" | "refuse"; fit: GateFit; overlaps: CalendarSlot[]; refusal?: SlotRefusal; oneAtATime: boolean }

/**
 * Whether a slot can be booked. Refused when the gate would turn a deploy away at its start (closed,
 * frozen, or a rule that can't be read), or when it overlaps another slot and the workspace refuses
 * overlaps. A slot the window closes on part-way, or one that overlaps under "warn", is booked with a warning.
 */
export function checkSlot(input: { environment: CalendarEnvironment; startsAt: Date; endsAt: Date; slots: readonly CalendarSlot[]; policy: CalendarPolicy; exceptId?: string }): SlotCheck {
  const fit = slotGateFit(input.environment.changeWindowRuleJson, input.startsAt, input.endsAt);
  const overlaps = overlappingSlots(input.environment.id, input.startsAt, input.endsAt, input.slots, input.exceptId);
  const oneAtATime = input.environment.laneMode === "one_at_a_time";
  const refusal: SlotRefusal | undefined = fit.kind === "unreadable" ? "slot_rule_unreadable"
    : fit.kind === "closed_at_start" ? "slot_gate_closed"
    : fit.kind === "frozen_at_start" ? "slot_frozen"
    : overlaps.length > 0 && input.policy.overlap === "refuse" ? "slot_overlaps" : undefined;
  if (refusal) return { verdict: "refuse", fit, overlaps, refusal, oneAtATime };
  return { verdict: fit.kind !== "fits" || overlaps.length > 0 ? "warn" : "clear", fit, overlaps, oneAtATime };
}

/* ── Words ────────────────────────────────────────────────────────── */

export function calendarTime(iso: string | number, timeZone?: string): string {
  return new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) });
}
export function clockTime(iso: string | number, timeZone?: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) });
}
export function spanWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  return `${Math.round(hours / 24)} days`;
}

/** The sentences under a slot (or a slot being booked): what the gate says, and who else is booked. */
export function checkSentences(check: SlotCheck, envName: string, startsAt: Date, timeZone?: string): string[] {
  const out: string[] = [];
  const f = check.fit;
  if (f.kind === "fits") out.push(`Inside ${envName}'s change window the whole time.`);
  else if (f.kind === "closes_during") out.push(`${envName}'s window closes at ${clockTime(f.at, timeZone)}, ${spanWords(Date.parse(f.at) - startsAt.getTime())} into the slot. A deploy sent after that is turned away.`);
  else if (f.kind === "frozen_during") out.push(`A freeze starts at ${clockTime(f.at, timeZone)}: ${f.reason}. Deploy before then.`);
  else if (f.kind === "closed_at_start") out.push(f.nextOpen ? `${envName} is closed then. It next opens ${calendarTime(f.nextOpen, timeZone)}.` : `${envName} is closed then, with no opening ahead.`);
  else if (f.kind === "frozen_at_start") out.push(`${envName} is frozen then: ${f.reason}. The freeze ends ${calendarTime(f.endsAt, timeZone)}.`);
  else out.push(`${envName}'s change window rule can't be read, so the release gate refuses every deploy until it is fixed.`);
  if (check.overlaps.length > 0) {
    const names = check.overlaps.slice(0, 2).map((s) => `${s.bookedBy} (${s.title}, ${clockTime(s.startsAt, timeZone)} to ${clockTime(s.endsAt, timeZone)})`).join(" and ");
    const more = check.overlaps.length > 2 ? ` and ${check.overlaps.length - 2} more` : "";
    out.push(`Overlaps ${names}${more}.${check.oneAtATime ? ` One deploy at a time is on for ${envName}, so you take turns in the order you ask.` : ""}`);
  }
  return out;
}

export const CALENDAR_ERRORS: Record<string, string> = {
  slot_title_required: "Say what you're deploying.",
  slot_time_invalid: "Choose a start and an end.",
  slot_in_past: "That time has already passed.",
  slot_too_short: `A slot is at least ${SLOT_MIN_MINUTES} minutes.`,
  slot_too_long: `A slot is at most ${SLOT_MAX_MINUTES / 60} hours.`,
  slot_too_far_ahead: `Slots can be booked up to ${BOOK_AHEAD_DAYS} days ahead.`,
  slot_repository_invalid: "Write the repository as owner/name.",
  slot_ref_invalid: "That branch or tag name can't be used.",
  environment_not_found: "That environment no longer exists.",
  slot_gate_closed: "The environment is closed at that time, so the release gate would turn the deploy away. Choose a time inside its change window.",
  slot_frozen: "The environment is frozen at that time. Choose a time after the freeze.",
  slot_rule_unreadable: "This environment's change window rule can't be read. An owner or admin can fix it in Settings → Environments.",
  slot_no_opening: "There's no clear time for a slot that long on this environment in the next 14 days. Try a shorter slot or book an exact time.",
  slot_overlaps: "Another slot is booked on this environment then, and this workspace doesn't allow overlapping slots.",
  slot_not_found: "That slot no longer exists.",
  slot_not_yours: "Only the person who has a slot, or an owner or admin, can change or cancel it.",
  slot_already_over: "That slot is already over, so it stays on the record.",
  slot_repeat_invalid: "Choose how often the slot repeats and how many times (2 to 26).",
  slot_already_started: "That slot has already started, so its start can't move. You can still change when it ends.",
  slot_change_empty: "Nothing was changed.",
  slot_not_open: "That slot hasn't started yet. Cancel it instead.",
  slot_in_ticket: "That slot belongs to a change ticket, so its time and its owner stay as the ticket says.",
  slot_person_not_found: "That person isn't a member of this workspace.",
  slot_same_person: "That person already has this slot.",
  calendar_manage_required: "Only owners and admins can change the calendar rules.",
  calendar_feeds_off: "Calendar subscriptions are turned off for this workspace. An owner or admin can turn them on in the cockpit, Governance → Deploy calendar.",
  feed_not_found: "That subscription link no longer exists.",
  calendar_policy_invalid: "Choose one option for each rule.",
  deploy_calendar_unavailable: "The deploy calendar couldn't be read just now. Try again in a moment.",
  slot_rule_invalid: "Choose an environment and whether it needs a booked slot.",
  deploy_slot_required: "This environment takes deploys only inside your own booked slot. Book one in Deployments → Calendar.",
  deploy_slot_holds: "This environment takes deploys only in a booked slot, and none that covers this run is open now. It goes on by itself when one opens.",
  deploy_slots_unavailable: "V19 couldn't read the deploy calendar to check your slot, so the deploy didn't go. Try again in a moment.",
};

/* ── Planned against what happened ────────────────────────────────── */

export type SlotOutcome = "upcoming" | "now" | "overdue" | "on_time" | "late" | "missed" | "cancelled";
export interface ReconciledSlot { slot: CalendarSlot; outcome: SlotOutcome; deploy?: CalendarDeploy; lateByMs?: number }
export interface Reconciliation { slots: ReconciledSlot[]; unplanned: CalendarDeploy[] }

const sameRepo = (a?: string | null, b?: string | null) => !a || !b || a.toLowerCase() === b.toLowerCase();
const sentAt = (d: CalendarDeploy) => Date.parse(d.startedAt ?? d.at);

/**
 * Matches each booked slot with the first deploy to its environment (and repository, when the slot names
 * one) sent from 15 minutes before it starts to its end (on time), or up to 2 hours after it ends (late).
 * A deploy matches at most one slot. Deploys that match none are "without a slot".
 */
export function reconcile(slots: readonly CalendarSlot[], deploys: readonly CalendarDeploy[], now: Date): Reconciliation {
  const t = now.getTime();
  const used = new Set<string>();
  const ordered = [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  const byTime = [...deploys].sort((a, b) => sentAt(a) - sentAt(b) || a.id.localeCompare(b.id));
  const out: ReconciledSlot[] = ordered.map((slot) => {
    if (slot.status === "cancelled") return { slot, outcome: "cancelled" };
    const s0 = Date.parse(slot.startsAt); const s1 = Date.parse(slot.endsAt);
    const candidates = byTime.filter((d) => !used.has(d.id) && d.environmentId === slot.environmentId && sameRepo(slot.repositoryFullName, d.repositoryFullName));
    const onTime = candidates.find((d) => sentAt(d) >= s0 - EARLY_GRACE_MS && sentAt(d) <= s1);
    if (onTime) { used.add(onTime.id); return { slot, outcome: "on_time", deploy: onTime }; }
    const late = candidates.find((d) => sentAt(d) > s1 && sentAt(d) <= s1 + LATE_GRACE_MS);
    if (late) { used.add(late.id); return { slot, outcome: "late", deploy: late, lateByMs: sentAt(late) - s1 }; }
    if (t < s0) return { slot, outcome: "upcoming" };
    if (t <= s1) return { slot, outcome: "now" };
    if (t <= s1 + LATE_GRACE_MS) return { slot, outcome: "overdue" };
    return { slot, outcome: "missed" };
  });
  return { slots: out, unplanned: byTime.filter((d) => !used.has(d.id)) };
}

export const OUTCOME_WORD: Record<SlotOutcome, string> = {
  upcoming: "Booked", now: "Slot open now", overdue: "Slot over, no deploy yet", on_time: "Went out on time", late: "Went out late", missed: "Didn't happen", cancelled: "Cancelled",
};
export const OUTCOME_TONE: Record<SlotOutcome, "neutral" | "running" | "success" | "attention" | "failed"> = {
  upcoming: "neutral", now: "running", overdue: "attention", on_time: "success", late: "attention", missed: "failed", cancelled: "neutral",
};

/** One line for the planned-against-actual record over a period. */
export function reconciliationSummary(r: Reconciliation, fromMs: number, toMs: number): string {
  const inRange = r.slots.filter((x) => { const s = Date.parse(x.slot.startsAt); return s >= fromMs && s < toMs && x.outcome !== "cancelled" && x.outcome !== "upcoming"; });
  const count = (o: SlotOutcome) => inRange.filter((x) => x.outcome === o).length;
  const unplanned = r.unplanned.filter((d) => { const s = sentAt(d); return s >= fromMs && s < toMs; }).length;
  if (inRange.length === 0 && unplanned === 0) return "No slots or deploys in these days.";
  const parts = [`${count("on_time")} went out on time`, count("late") && `${count("late")} late`, count("missed") && `${count("missed")} didn't happen`, (count("now") + count("overdue")) && `${count("now") + count("overdue")} still open`].filter(Boolean);
  const lead = inRange.length === 0 ? "No slots were booked." : `${inRange.length} ${inRange.length === 1 ? "slot" : "slots"}: ${parts.join(", ")}.`;
  return unplanned > 0 ? `${lead} ${unplanned} ${unplanned === 1 ? "deploy" : "deploys"} went out without a slot.` : lead;
}

/* ── What needs a look ahead ──────────────────────────────────────── */

export interface UpcomingSlot { slot: CalendarSlot; envName: string; check: SlotCheck }

/**
 * Every booked slot from now on, re-checked against today's rules: a freeze added after booking, a window
 * changed, or another slot booked on top shows here at once, with no stored flag that could go stale.
 */
export function upcomingSlots(slots: readonly CalendarSlot[], environments: readonly CalendarEnvironment[], policy: CalendarPolicy, now: Date): UpcomingSlot[] {
  const envs = new Map(environments.map((e) => [e.id, e]));
  return slots.filter((s) => s.status === "booked" && Date.parse(s.endsAt) > now.getTime())
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id))
    .flatMap((slot) => {
      const env = envs.get(slot.environmentId);
      if (!env) return [];
      // A slot already under way is checked from now: the part that has passed can't be changed.
      const from = new Date(Math.max(Date.parse(slot.startsAt), now.getTime()));
      return [{ slot, envName: env.name, check: checkSlot({ environment: env, startsAt: from, endsAt: new Date(slot.endsAt), slots, policy: { ...policy, overlap: "warn" }, exceptId: slot.id }) }];
    });
}

/** "2 slots need a look" headline for the agenda: slots that the gate would now refuse or that clash. */
export function agendaHeadline(upcoming: readonly UpcomingSlot[]): string {
  if (upcoming.length === 0) return "Nothing booked ahead.";
  const blocked = upcoming.filter((u) => u.check.verdict === "refuse").length;
  const clash = upcoming.filter((u) => u.check.overlaps.length > 0).length;
  const lead = `${upcoming.length} ${upcoming.length === 1 ? "slot" : "slots"} booked ahead`;
  if (blocked > 0) return `${lead}. ${blocked} now ${blocked === 1 ? "falls" : "fall"} where the gate would refuse the deploy.`;
  if (clash > 0) return `${lead}. ${clash} overlap another slot.`;
  return `${lead}, all inside their change windows.`;
}

/* ── Freezes for the subscribed calendar ──────────────────────────── */

export interface FreezeSpan { environmentId: string; from: string; to: string; reason: string }

/** Freeze stretches per environment between two times, from the same rule the gate uses (15-minute steps). */
export function freezeSpans(environments: readonly CalendarEnvironment[], from: Date, to: Date, stepMs = 15 * MINUTE): FreezeSpan[] {
  const out: FreezeSpan[] = [];
  for (const env of environments) {
    const rule = parseChangeWindowRule(env.changeWindowRuleJson);
    if (rule.kind !== "rule") continue;
    if (rule.rule.freezes.length === 0 && (rule.rule.recurringFreezes ?? []).length === 0) continue;
    let open: { start: number; reason: string } | null = null;
    for (let t = from.getTime(); t <= to.getTime(); t += stepMs) {
      const d = evaluateChangeWindow(rule, new Date(t));
      const reason = !d.open && d.reason === "freeze" ? d.freezeReason : null;
      if (open && (reason === null || reason !== open.reason || t === to.getTime())) {
        out.push({ environmentId: env.id, from: new Date(open.start).toISOString(), to: new Date(t).toISOString(), reason: open.reason });
        open = null;
      }
      if (reason !== null && !open && t < to.getTime()) open = { start: t, reason };
    }
  }
  return out;
}

/* ── Openings: times the gate would let a deploy through ──────────── */

const QUARTER = 15 * MINUTE;
const ceilQuarter = (t: number) => Math.ceil(t / QUARTER) * QUARTER;

/**
 * The next times a slot of `minutes` on this environment would be clear: inside the change window the
 * whole time, outside every freeze, and clear of other booked slots. Found with the same checkSlot the
 * booking uses, so a suggestion is never one the booking would warn about or refuse. Spread out (each at
 * least three hours after the one before) so the choices aren't four neighbouring quarter hours.
 */
export function suggestOpenings(input: { environment: CalendarEnvironment; minutes: number; from: Date; slots: readonly CalendarSlot[]; policy: CalendarPolicy; limit?: number; days?: number }): Array<{ startsAt: string; endsAt: string }> {
  const len = Math.max(SLOT_MIN_MINUTES, Math.min(SLOT_MAX_MINUTES, Math.floor(input.minutes))) * MINUTE;
  const limit = Math.max(1, Math.min(8, input.limit ?? 4));
  const stop = input.from.getTime() + Math.max(1, Math.min(BOOK_AHEAD_DAYS, input.days ?? 14)) * DAY;
  const gap = Math.max(len, 3 * 60 * MINUTE);
  const out: Array<{ startsAt: string; endsAt: string }> = [];
  let t = ceilQuarter(input.from.getTime() + MINUTE);
  for (let guard = 0; guard < 4000 && t < stop && out.length < limit; guard++) {
    const check = checkSlot({ environment: input.environment, startsAt: new Date(t), endsAt: new Date(t + len), slots: input.slots, policy: { ...input.policy, overlap: "refuse" } });
    const f = check.fit;
    let next = t + QUARTER;
    if (check.verdict === "clear") {
      out.push({ startsAt: new Date(t).toISOString(), endsAt: new Date(t + len).toISOString() });
      next = ceilQuarter(t + gap);
    } else if (f.kind === "unreadable") break;
    else if (f.kind === "closed_at_start") { if (!f.nextOpen) break; next = ceilQuarter(Date.parse(f.nextOpen)); }
    else if (f.kind === "frozen_at_start") next = ceilQuarter(Date.parse(f.endsAt));
    else if (f.kind === "closes_during" || f.kind === "frozen_during") next = ceilQuarter(Date.parse(f.at));
    else if (check.overlaps.length > 0) next = ceilQuarter(Math.max(...check.overlaps.map((s) => Date.parse(s.endsAt))));
    t = Math.max(next, t + QUARTER);
  }
  return out;
}

/** "Today 14:00", "Tomorrow 09:30", or the day and time further out. */
export function dayAndTime(iso: string, now: Date, timeZone?: string): string {
  const day = (d: Date) => d.toLocaleDateString("en-GB", timeZone ? { timeZone } : {});
  const at = new Date(iso);
  if (day(at) === day(now)) return `Today ${clockTime(iso, timeZone)}`;
  if (day(at) === day(new Date(now.getTime() + DAY))) return `Tomorrow ${clockTime(iso, timeZone)}`;
  return calendarTime(iso, timeZone);
}
