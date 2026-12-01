/**
 * Workspace deployment freezes (parity: Octopus deployment freezes, incident "stop the line"). Pure.
 *
 * Starting a freeze adds one freeze period to each chosen environment's change window rule; ending it
 * early shortens only the active freezes with exactly that reason. Existing windows and other freezes
 * are preserved, so a freeze never loosens anything it did not add. Enforcement is the existing change
 * window gate, which already applies to people and AI agents alike.
 */
import { evaluateChangeWindow, freezesBetween, parseChangeWindowRule, WEEKDAYS, type ChangeWindowRule } from "./environmentChangeWindow";

export const MAX_FREEZE_HOURS = 14 * 24;
/** Owners can freeze longer, for a whole peak season (10 weeks), and schedule it up to 180 days ahead. */
export const MAX_OWNER_FREEZE_HOURS = 70 * 24;
export const MAX_FREEZE_LEAD_DAYS = 180;
export const MAX_FREEZES_PER_RULE = 50;
export type FreezeEditError = "rule_unreadable" | "too_many_freezes";

const toJson = (rule: ChangeWindowRule): ChangeWindowRule => ({
  weekdays: [...rule.weekdays], utcWindows: rule.utcWindows.map((w) => ({ ...w })), freezes: rule.freezes.map((f) => ({ ...f })),
  // A freeze must never drop the zone or the weekly freezes it didn't add.
  ...(rule.timeZone ? { timeZone: rule.timeZone } : {}),
  ...(rule.recurringFreezes?.length ? { recurringFreezes: rule.recurringFreezes.map((f) => ({ ...f, weekdays: [...f.weekdays] })) } : {}),
  ...(rule.liftedFreezes?.length ? { liftedFreezes: rule.liftedFreezes.map((l) => ({ ...l })) } : {}),
});

/** Adds a freeze to a stored rule (or to no rule). Expired freezes are dropped to make room, never active ones. */
export function addFreeze(stored: unknown, freeze: { startUtc: string; endUtc: string; reason: string; selector?: string }, now: Date): { ok: true; rule: ChangeWindowRule } | { ok: false; error: FreezeEditError } {
  const parsed = parseChangeWindowRule(stored);
  if (parsed.kind === "unreadable") return { ok: false, error: "rule_unreadable" };
  const base: ChangeWindowRule = parsed.kind === "rule" ? toJson(parsed.rule) : { weekdays: [...WEEKDAYS], utcWindows: [], freezes: [] };
  const live = base.freezes.filter((f) => Date.parse(f.endUtc) > now.getTime());
  if (live.length >= MAX_FREEZES_PER_RULE) return { ok: false, error: "too_many_freezes" };
  return { ok: true, rule: { ...base, freezes: [...live, { ...freeze }] } };
}

/** Ends active freezes with exactly this reason at `now`. Returns null when none matched. */
export function endFreezeEarly(stored: unknown, reason: string, now: Date): { ok: true; rule: ChangeWindowRule | null; ended: number } | { ok: false; error: "rule_unreadable" } {
  const parsed = parseChangeWindowRule(stored);
  if (parsed.kind === "unreadable") return { ok: false, error: "rule_unreadable" };
  if (parsed.kind === "none") return { ok: true, rule: null, ended: 0 };
  const t = now.getTime();
  let ended = 0;
  const freezes = parsed.rule.freezes.flatMap((f) => {
    const s = Date.parse(f.startUtc), e = Date.parse(f.endUtc);
    if (f.reason !== reason || e <= t) return [f];
    ended += 1;
    if (s >= t) return []; // scheduled with this reason but not started: drop it
    return [{ ...f, endUtc: new Date(t).toISOString() }];
  });
  // A weekly freeze in force with this reason: end this week's occurrence now (the weekly rule stays).
  const lifted = [...(parsed.rule.liftedFreezes ?? []).filter((l) => Date.parse(l.endedAtUtc) > t - 8 * 86_400_000)];
  const oneOff = new Set(parsed.rule.freezes.map((f) => `${f.startUtc}|${f.endUtc}`));
  for (const f of freezesBetween(parsed.rule, t - 8 * 86_400_000, 9)) {
    if (oneOff.has(`${f.startUtc}|${f.endUtc}`) || f.reason !== reason) continue;
    if (Date.parse(f.startUtc) <= t && t < Date.parse(f.endUtc)) { lifted.push({ occurrenceStartUtc: f.startUtc, endedAtUtc: new Date(t).toISOString(), reason }); ended += 1; }
  }
  if (!ended) return { ok: true, rule: toJson(parsed.rule), ended: 0 };
  const rule: ChangeWindowRule = { ...toJson(parsed.rule), freezes, ...(lifted.length ? { liftedFreezes: lifted } : {}) };
  return { ok: true, rule: rule.utcWindows.length === 0 && rule.freezes.length === 0 && !rule.recurringFreezes?.length ? null : rule, ended };
}

export interface FreezeEnvironment { id: string; name: string; tier: string; changeWindowRuleJson: unknown }
export interface ActiveFreeze { reason: string; until: string; environments: string[] }

/** Active freezes across environments, grouped by reason and end time. Unreadable rules are reported separately. */
export function activeFreezes(envs: readonly FreezeEnvironment[], now: Date): { freezes: ActiveFreeze[]; unreadable: string[] } {
  const groups = new Map<string, ActiveFreeze>(); const unreadable: string[] = [];
  for (const e of envs) {
    const parsed = parseChangeWindowRule(e.changeWindowRuleJson);
    if (parsed.kind === "unreadable") { unreadable.push(e.name); continue; }
    const d = evaluateChangeWindow(parsed, now);
    if (d.open || d.reason !== "freeze") continue;
    const key = `${d.freezeReason}\u0000${d.freezeEndsAt}`;
    const g = groups.get(key) ?? { reason: d.freezeReason, until: d.freezeEndsAt, environments: [] };
    g.environments.push(e.name); groups.set(key, g);
  }
  return { freezes: [...groups.values()].sort((a, b) => (a.until < b.until ? -1 : 1)), unreadable };
}

export interface UpcomingFreeze { environment: string; reason: string; startUtc: string; endUtc: string; weekly: boolean }

/** Freeze calendar: every freeze, one-off or weekly, overlapping the next `days` days, soonest first. */
export function upcomingFreezes(envs: readonly FreezeEnvironment[], now: Date, days = 30): UpcomingFreeze[] {
  const out: UpcomingFreeze[] = [];
  for (const e of envs) {
    const parsed = parseChangeWindowRule(e.changeWindowRuleJson);
    if (parsed.kind !== "rule") continue;
    const oneOff = new Set(parsed.rule.freezes.map((f) => `${f.startUtc}|${f.endUtc}`));
    for (const f of freezesBetween(parsed.rule, now.getTime(), days)) out.push({ environment: e.name, reason: f.reason, startUtc: f.startUtc, endUtc: f.endUtc, weekly: !oneOff.has(`${f.startUtc}|${f.endUtc}`) });
  }
  return out.sort((a, b) => (a.startUtc < b.startUtc ? -1 : a.startUtc > b.startUtc ? 1 : a.environment < b.environment ? -1 : 1)).slice(0, 2000);
}

/**
 * Freezes started by tag selector that a NEW environment with these tags should also get: every one that
 * hasn't ended, from any environment's rule, once per reason and period. So a year-end freeze on
 * "tenant:*" also covers a tenant onboarded after it was scheduled.
 */
export function inheritedSelectorFreezes(tags: readonly string[], rules: readonly unknown[], now: Date, matches: (tags: readonly string[], selector: string) => boolean): Array<{ startUtc: string; endUtc: string; reason: string; selector: string }> {
  const out = new Map<string, { startUtc: string; endUtc: string; reason: string; selector: string }>();
  for (const stored of rules) {
    const parsed = parseChangeWindowRule(stored);
    if (parsed.kind !== "rule") continue;
    for (const f of parsed.rule.freezes) {
      if (!f.selector || Date.parse(f.endUtc) <= now.getTime() || !matches(tags, f.selector)) continue;
      out.set(`${f.reason}|${f.startUtc}|${f.endUtc}`, { startUtc: f.startUtc, endUtc: f.endUtc, reason: f.reason, selector: f.selector });
    }
  }
  return [...out.values()];
}
