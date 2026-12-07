/**
 * Environment change windows (parity item: scheduled deploys inside change windows). Pure.
 *
 * Reads Environment.changeWindowRuleJson, which has existed in the schema with this documented shape:
 *   { "weekdays": ["Mon","Tue"], "utcWindows": [{"start":"22:00","end":"06:00"}],
 *     "freezes": [{"startUtc":"2026-12-20T00:00:00Z","endUtc":"2027-01-03T00:00:00Z","reason":"Holiday freeze"}] }
 * A window whose end is not after its start crosses midnight; "weekdays" names the day it starts.
 * No rule means no window restriction. Freezes always win over windows.
 *
 * Optional, for teams that don't think in UTC:
 *   "timeZone": "America/New_York"  → windows and recurring freezes are wall-clock times there,
 *                                     daylight-saving changes included (default UTC)
 *   "recurringFreezes": [{"weekdays":["Fri"],"start":"16:00","end":"24:00","reason":"No Friday deploys"}]
 *   Weekly freeze weekdays may be ranges ("Mon-Fri", "Sat-Sun"); an end of 23:59 is read as end of day.
 */

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/**
 * Weekday names, lists and ranges ("Mon", "Sat,Sun", "Mon-Fri", "Fri-Mon" wraps over the weekend), in the
 * order written (a range in day order), or null when any part isn't a weekday. Case-insensitive.
 */
export function expandWeekdays(tokens: readonly unknown[]): Weekday[] | null {
  const canon = (v: string) => WEEKDAYS.find((d) => d.toLowerCase() === v.trim().slice(0, 3).toLowerCase() && v.trim().length >= 3);
  const out = new Set<Weekday>();
  for (const token of tokens) {
    if (typeof token !== "string") return null;
    for (const part of token.split(/[\s,]+/).filter(Boolean)) {
      const range = /^([A-Za-z]+)\s*[-–]\s*([A-Za-z]+)$/.exec(part);
      if (range) {
        const a = canon(range[1]), b = canon(range[2]);
        if (!a || !b) return null;
        for (let i = WEEKDAYS.indexOf(a); ; i = (i + 1) % 7) { out.add(WEEKDAYS[i]); if (WEEKDAYS[i] === b) break; }
      } else {
        const d = canon(part);
        if (!d) return null;
        out.add(d);
      }
    }
  }
  return out.size ? [...out] : null;
}
export interface ChangeWindowRule {
  weekdays: Weekday[];
  /** HH:MM windows, in `timeZone` when set, otherwise UTC (the name is kept for stored rules). */
  utcWindows: Array<{ start: string; end: string }>;
  /** selector: set when the freeze was started for environments matching tags; new matching environments get it too. */
  freezes: Array<{ startUtc: string; endUtc: string; reason: string; selector?: string }>;
  /** IANA time zone for windows and recurring freezes. Absent means UTC. */
  timeZone?: string;
  /** Weekly freezes in `timeZone`, e.g. no deploys on Friday afternoons. */
  recurringFreezes?: Array<{ weekdays: Weekday[]; start: string; end: string; reason: string }>;
  /** Weekly freeze occurrences ended early from the freeze controls: that occurrence ends at endedAtUtc. */
  liftedFreezes?: Array<{ occurrenceStartUtc: string; endedAtUtc: string; reason: string }>;
}
/** endUtc is null when only freezes are configured and no later freeze is known. */
export type NextOpen = { startUtc: string; endUtc: string | null };
export type ParsedRule = { kind: "none" } | { kind: "rule"; rule: ChangeWindowRule } | { kind: "unreadable"; error: string };
export type WindowDecision =
  | { open: true; reason: "no_rule" | "inside_window"; closesAt: string | null }
  | { open: false; reason: "outside_window"; nextOpen: NextOpen | null }
  | { open: false; reason: "freeze"; freezeReason: string; freezeEndsAt: string; nextOpen: NextOpen | null };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** An end time may also be 24:00: the end of the day, so a freeze can cover a whole day. */
const END = /^(([01]\d|2[0-3]):([0-5]\d)|24:00)$/;
const minutes = (hhmm: string) => { if (hhmm === "24:00") return 1440; const m = HHMM.exec(hhmm)!; return Number(m[1]) * 60 + Number(m[2]); };
const DAY = 86_400_000;
/** A weekly freeze ending 23:59 means "to the end of the day": treat it as 24:00 so no minute is left open. */
const endOfDay = (end: string) => (end === "23:59" ? "24:00" : end);

export function parseChangeWindowRule(json: unknown): ParsedRule {
  if (json === null || json === undefined) return { kind: "none" };
  if (typeof json !== "object" || Array.isArray(json)) return { kind: "unreadable", error: "The change window couldn't be read. Set it again in Settings → Environments." };
  const r = json as Record<string, unknown>;
  const weekdays = r.weekdays === undefined ? [...WEEKDAYS] : r.weekdays;
  if (!Array.isArray(weekdays) || weekdays.length === 0 || !weekdays.every((d) => (WEEKDAYS as readonly string[]).includes(d as string))) return { kind: "unreadable", error: "Choose at least one weekday, such as Mon or Tue." };
  const windows = r.utcWindows === undefined ? [] : r.utcWindows;
  if (!Array.isArray(windows) || windows.length > 14 || !windows.every((w) => w && typeof w === "object" && HHMM.test((w as { start?: unknown }).start as string) && END.test((w as { end?: unknown }).end as string))) return { kind: "unreadable", error: "List up to 14 windows as HH:MM-HH:MM in the environment's time zone." };
  const freezes = r.freezes === undefined ? [] : r.freezes;
  if (!Array.isArray(freezes) || freezes.length > 50) return { kind: "unreadable", error: "Add at most 50 freezes." };
  for (const f of freezes) {
    const x = f as Record<string, unknown> | null;
    const s = Date.parse(String(x?.startUtc)), e = Date.parse(String(x?.endUtc));
    if (!x || !Number.isFinite(s) || !Number.isFinite(e) || e <= s || typeof x.reason !== "string" || !x.reason.trim() || x.reason.length > 200) return { kind: "unreadable", error: "Each freeze needs a start, a later end and a reason." };
  }
  const timeZone = r.timeZone === undefined || r.timeZone === null ? undefined : r.timeZone;
  if (timeZone !== undefined && !isTimeZone(timeZone)) return { kind: "unreadable", error: "Choose a time zone such as America/New_York or Europe/London." };
  const recurring = r.recurringFreezes === undefined ? [] : r.recurringFreezes;
  if (!Array.isArray(recurring) || recurring.length > 14) return { kind: "unreadable", error: "Add at most 14 weekly freezes." };
  for (const f of recurring) {
    const x = f as Record<string, unknown> | null;
    if (!x || !Array.isArray(x.weekdays) || x.weekdays.length === 0 || !expandWeekdays(x.weekdays)
      || !HHMM.test(x.start as string) || !END.test(x.end as string) || x.start === x.end || typeof x.reason !== "string" || !x.reason.trim() || x.reason.length > 200) {
      return { kind: "unreadable", error: "Each recurring freeze needs weekdays, HH:MM start and end, and a reason." };
    }
  }
  const lifted = r.liftedFreezes === undefined ? [] : r.liftedFreezes;
  if (!Array.isArray(lifted) || lifted.length > 50 || !lifted.every((l) => { const x = l as Record<string, unknown> | null; return !!x && Number.isFinite(Date.parse(String(x.occurrenceStartUtc))) && Number.isFinite(Date.parse(String(x.endedAtUtc))) && typeof x.reason === "string" && x.reason.length <= 200; })) return { kind: "unreadable", error: "liftedFreezes is invalid." };
  if (windows.length === 0 && freezes.length === 0 && recurring.length === 0) return { kind: "none" };
  return { kind: "rule", rule: {
    weekdays: [...new Set(weekdays as Weekday[])],
    utcWindows: (windows as Array<{ start: string; end: string }>).map((w) => ({ start: w.start, end: w.end })),
    freezes: (freezes as Array<{ startUtc: string; endUtc: string; reason: string; selector?: unknown }>).map((f) => ({ startUtc: new Date(f.startUtc).toISOString(), endUtc: new Date(f.endUtc).toISOString(), reason: f.reason.trim(), ...(typeof f.selector === "string" && f.selector.trim() && f.selector.length <= 200 ? { selector: f.selector.trim() } : {}) })),
    ...(timeZone && timeZone !== "UTC" ? { timeZone: timeZone as string } : {}),
    ...(lifted.length ? { liftedFreezes: (lifted as Array<{ occurrenceStartUtc: string; endedAtUtc: string; reason: string }>).map((l) => ({ occurrenceStartUtc: new Date(l.occurrenceStartUtc).toISOString(), endedAtUtc: new Date(l.endedAtUtc).toISOString(), reason: l.reason })) } : {}),
    ...(recurring.length ? { recurringFreezes: (recurring as Array<{ weekdays: string[]; start: string; end: string; reason: string }>).map((f) => ({ weekdays: expandWeekdays(f.weekdays)!, start: f.start, end: f.end, reason: f.reason.trim() })) } : {}),
  } };
}

function isTimeZone(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$|^UTC$/.test(value)) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true; } catch { return false; }
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();
/** Milliseconds the zone is ahead of UTC at instant t. */
function zoneOffset(timeZone: string, t: number): number {
  if (timeZone === "UTC") return 0;
  let f = offsetFormatters.get(timeZone);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }); offsetFormatters.set(timeZone, f); }
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return asUtc - Math.floor(t / 1000) * 1000;
}
/** The instant a wall-clock time (local day start + minutes) happens in the zone. A time skipped by a
 *  daylight-saving jump resolves to the instant just after the jump. */
function zonedInstant(timeZone: string, localDayStartAsUtc: number, minute: number): number {
  const wall = localDayStartAsUtc + minute * 60_000;
  let t = wall - zoneOffset(timeZone, wall);
  t = wall - zoneOffset(timeZone, t);
  return t;
}
/** The local calendar day (as a UTC midnight) containing instant t in the zone. */
function localDay(timeZone: string, t: number): number {
  return Math.floor((t + zoneOffset(timeZone, t)) / DAY) * DAY;
}

/** Weekly HH:MM spans (in the rule's zone) as concrete instants overlapping [from, from + days). */
function weekly(timeZone: string, weekdays: readonly Weekday[], spans: ReadonlyArray<{ start: string; end: string }>, from: number, days: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  const day0 = localDay(timeZone, from) - DAY; // include yesterday for spans crossing midnight
  for (let d = 0; d <= days + 1; d++) {
    const dayStart = day0 + d * DAY;
    if (!weekdays.includes(WEEKDAYS[new Date(dayStart).getUTCDay()])) continue;
    for (const w of spans) {
      const s = minutes(w.start), e = minutes(w.end);
      const start = zonedInstant(timeZone, dayStart, s), end = zonedInstant(timeZone, dayStart, e > s ? e : e + 1440);
      if (end > from && end > start) out.push({ start, end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Concrete window occurrences overlapping [from, from + days). */
function occurrences(rule: ChangeWindowRule, from: number, days: number): Array<{ start: number; end: number }> {
  if (rule.utcWindows.length === 0) return [{ start: from - DAY, end: from + days * DAY }]; // freezes only: always open otherwise
  return weekly(rule.timeZone ?? "UTC", rule.weekdays, rule.utcWindows, from, days);
}

/**
 * Change-window occurrences overlapping [from, from + days), as instants. Null when the rule has no
 * windows (deploys are allowed any time outside freezes). For the change calendar.
 */
export function windowsBetween(rule: ChangeWindowRule, from: number, days: number): Array<{ start: number; end: number }> | null {
  if (rule.utcWindows.length === 0) return null;
  const to = from + days * DAY;
  return weekly(rule.timeZone ?? "UTC", rule.weekdays, rule.utcWindows, from, days).filter((o) => o.start < to && o.end > from);
}

/** Every freeze overlapping [from, from + days): one-off freezes plus recurring ones made concrete. */
export function freezesBetween(rule: ChangeWindowRule, from: number, days: number): Array<{ startUtc: string; endUtc: string; reason: string }> {
  const to = from + days * DAY;
  const oneOff = rule.freezes.filter((f) => Date.parse(f.endUtc) > from && Date.parse(f.startUtc) < to);
  const lifted = new Map((rule.liftedFreezes ?? []).map((l) => [`${Date.parse(l.occurrenceStartUtc)}|${l.reason}`, Date.parse(l.endedAtUtc)]));
  const recurring = (rule.recurringFreezes ?? []).flatMap((f) => weekly(rule.timeZone ?? "UTC", f.weekdays, [{ start: f.start, end: endOfDay(f.end) }], from, days)
    .filter((o) => o.start < to)
    .map((o) => ({ ...o, end: Math.min(o.end, lifted.get(`${o.start}|${f.reason}`) ?? o.end) }))
    .filter((o) => o.end > o.start)
    .map((o) => ({ startUtc: new Date(o.start).toISOString(), endUtc: new Date(o.end).toISOString(), reason: f.reason })));
  return [...oneOff, ...recurring].sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}

/** The rule with recurring freezes expanded around t, so window maths only sees concrete freezes. */
function concrete(rule: ChangeWindowRule, t: number): ChangeWindowRule {
  if (!rule.recurringFreezes?.length) return rule;
  return { ...rule, freezes: freezesBetween(rule, t - 8 * DAY, 48) };
}

/**
 * Freezes in force at `now` in the stored rule that the new rule no longer contains (same start and
 * end, any reason). Editing a change window must never quietly lift a freeze someone else set: a freeze
 * is ended on purpose, through the freeze controls, with a reason and an audit record.
 */
export function activeFreezesRemoved(before: unknown, after: ChangeWindowRule | null, now: Date): Array<{ startUtc: string; endUtc: string; reason: string }> {
  // Whatever the edit (removing a freeze, a weekly freeze, the whole rule, or changing the time zone),
  // if deployments are frozen now and would not be after it, the edit lifts a freeze in force.
  const was = evaluateChangeWindow(parseChangeWindowRule(before), now);
  if (was.open || was.reason !== "freeze") return [];
  const will = evaluateChangeWindow(after ? { kind: "rule", rule: after } : { kind: "none" }, now);
  if (!will.open && will.reason === "freeze") return [];
  const parsed = parseChangeWindowRule(before);
  const t = now.getTime();
  return parsed.kind === "rule" ? freezesBetween(parsed.rule, t - 8 * DAY, 9).filter((f) => Date.parse(f.startUtc) <= t && t < Date.parse(f.endUtc)) : [];
}

function freezeAt(rule: ChangeWindowRule, t: number) {
  return rule.freezes.find((f) => Date.parse(f.startUtc) <= t && t < Date.parse(f.endUtc));
}

/** Earliest moment at or after t that is inside a window and outside every freeze, searching 31 days. */
function nextOpen(rule: ChangeWindowRule, t: number): NextOpen | null {
  for (const occ of occurrences(rule, t, 31)) {
    let start = Math.max(occ.start, t);
    for (let guard = 0; guard < 60 && start < occ.end; guard++) {
      const f = freezeAt(rule, start);
      if (!f) {
        const nextFreeze = rule.freezes.map((x) => Date.parse(x.startUtc)).filter((s) => s > start && s < occ.end).sort((a, b) => a - b)[0];
        const end = nextFreeze ?? occ.end;
        return { startUtc: new Date(start).toISOString(), endUtc: rule.utcWindows.length === 0 && !nextFreeze ? null : new Date(end).toISOString() };
      }
      start = Date.parse(f.endUtc);
    }
  }
  return null;
}

export function evaluateChangeWindow(parsed: ParsedRule, now: Date): WindowDecision {
  if (parsed.kind !== "rule") return { open: true, reason: "no_rule", closesAt: null };
  const t = now.getTime();
  const rule = concrete(parsed.rule, t);
  const freeze = freezeAt(rule, t);
  if (freeze) return { open: false, reason: "freeze", freezeReason: freeze.reason, freezeEndsAt: freeze.endUtc, nextOpen: nextOpen(rule, Date.parse(freeze.endUtc)) };
  if (rule.utcWindows.length === 0) return { open: true, reason: "inside_window", closesAt: rule.freezes.map((f) => Date.parse(f.startUtc)).filter((s) => s > t).sort((a, b) => a - b).map((s) => new Date(s).toISOString())[0] ?? null };
  const current = occurrences(rule, t, 1).find((o) => o.start <= t && t < o.end);
  if (current) {
    const freezeStart = rule.freezes.map((f) => Date.parse(f.startUtc)).filter((s) => s > t && s < current.end).sort((a, b) => a - b)[0];
    return { open: true, reason: "inside_window", closesAt: new Date(freezeStart ?? current.end).toISOString() };
  }
  return { open: false, reason: "outside_window", nextOpen: nextOpen(rule, t) };
}

/** Stable JSON for comparing what the caller read with what is stored. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}

/** Editable text form used by the desktop editor. */
export interface ChangeWindowForm {
  weekdays: Weekday[]; windowsText: string; freezesText: string;
  /** IANA zone for windows and weekly freezes; empty or "UTC" means UTC. */
  timeZone?: string;
  /** One weekly freeze per line: "Fri 16:00-24:00: reason" (several days: "Sat,Sun 00:00-24:00" or "Sat-Sun 00:00-24:00: reason"). */
  recurringText?: string;
}

export function ruleToForm(stored: unknown): ChangeWindowForm {
  const parsed = parseChangeWindowRule(stored);
  if (parsed.kind !== "rule") return { weekdays: [...WEEKDAYS], windowsText: "", freezesText: "", timeZone: "UTC", recurringText: "" };
  const { rule } = parsed;
  return {
    weekdays: rule.weekdays,
    windowsText: rule.utcWindows.map((w) => `${w.start}-${w.end}`).join(", "),
    freezesText: rule.freezes.map((f) => `${f.startUtc.replace(":00.000Z", "Z")} to ${f.endUtc.replace(":00.000Z", "Z")}: ${f.reason}`).join("\n"),
    timeZone: rule.timeZone ?? "UTC",
    recurringText: (rule.recurringFreezes ?? []).map((f) => `${f.weekdays.join(",")} ${f.start}-${f.end}: ${f.reason}`).join("\n"),
  };
}

/** Text form → stored rule (null when nothing is set), or an error to show next to the form. */
export function formToRule(form: ChangeWindowForm): { ok: true; rule: ChangeWindowRule | null } | { ok: false; error: string } {
  const windows = form.windowsText.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).map((s) => /^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/.exec(s));
  if (windows.some((w) => !w)) return { ok: false, error: "Write windows as HH:MM-HH:MM in the time zone above, separated by commas." };
  const freezes = form.freezesText.split("\n").map((s) => s.trim()).filter(Boolean).map((line) => /^(\S+)\s+to\s+(\S+)\s*:\s*(.+)$/.exec(line));
  if (freezes.some((f) => !f)) return { ok: false, error: "Write each freeze as: 2026-12-20 to 2027-01-02: reason" };
  const iso = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  const recurring = (form.recurringText ?? "").split("\n").map((s) => s.trim()).filter(Boolean).map((line) => /^([A-Za-z,\s–-]+?)\s+(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})\s*:\s*(.+)$/.exec(line));
  if (recurring.some((r) => !r || !expandWeekdays([r[1]]))) return { ok: false, error: "Write each weekly freeze as: Fri 16:00-24:00: reason (days can be Sat,Sun or a range such as Mon-Fri)" };
  const timeZone = (form.timeZone ?? "").trim();
  const candidate = {
    weekdays: form.weekdays,
    utcWindows: windows.map((w) => ({ start: w![1], end: w![2] })),
    freezes: freezes.map((f) => ({ startUtc: iso(f![1]), endUtc: iso(f![2]), reason: f![3] })),
    ...(timeZone && timeZone !== "UTC" ? { timeZone } : {}),
    ...(recurring.length ? { recurringFreezes: recurring.map((r) => ({ weekdays: expandWeekdays([r![1]])!, start: r![2], end: endOfDay(r![3]), reason: r![4] })) } : {}),
  };
  const parsed = parseChangeWindowRule(candidate);
  if (parsed.kind === "unreadable") return { ok: false, error: parsed.error };
  return { ok: true, rule: parsed.kind === "rule" ? parsed.rule : null };
}

/**
 * Ways a change from `before` to `after` allows deployments that `before` didn't: more days, longer
 * or extra hours, a different time zone, or fewer freezes. Empty when it is no looser. Used so only an
 * owner can loosen a change window, however it is edited.
 */
export function changeWindowLoosenings(before: ChangeWindowRule | null, after: ChangeWindowRule | null): string[] {
  if (!before) return [];
  if (!after) return ["change window removed, deployments allowed at any time"];
  const out: string[] = [];
  if (after.weekdays.some((d) => !before.weekdays.includes(d))) out.push("more days allowed");
  if (before.utcWindows.length > 0) {
    const inside = (w: { start: string; end: string }) => before.utcWindows.some((b) =>
      b.start <= b.end && w.start <= w.end ? b.start <= w.start && w.end <= b.end : b.start === w.start && b.end === w.end);
    if (after.utcWindows.length === 0 || after.utcWindows.some((w) => !inside(w))) out.push("longer or extra hours allowed");
  }
  if ((before.timeZone ?? "UTC") !== (after.timeZone ?? "UTC")) out.push("time zone changed");
  const freezeKey = (f: { startUtc: string; endUtc: string }) => `${f.startUtc}|${f.endUtc}`;
  const afterFreezes = new Set(after.freezes.map(freezeKey));
  if (before.freezes.some((f) => !afterFreezes.has(freezeKey(f)))) out.push("a freeze removed or changed");
  const recKey = (f: { weekdays: string[]; start: string; end: string }) => `${[...f.weekdays].sort().join(",")}|${f.start}|${f.end}`;
  const afterRec = new Set((after.recurringFreezes ?? []).map(recKey));
  if ((before.recurringFreezes ?? []).some((f) => !afterRec.has(recKey(f)))) out.push("a weekly freeze removed or changed");
  return out;
}

/** A moment shown in the rule's own time zone (UTC when it has none), e.g. "Mon, Dec 7, 09:00 EST". */
export function formatInRuleZone(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: timeZone || "UTC", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }).format(date);
  } catch {
    return date.toUTCString().replace(/:\d\d GMT$/, " UTC");
  }
}
