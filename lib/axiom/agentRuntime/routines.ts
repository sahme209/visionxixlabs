/**
 * Agent routines: scheduled Agent tasks and watches.
 *
 * Pure kernel (no I/O). A routine repeats one instruction on a cadence, as
 * the person who created it:
 *
 *   - a "schedule" runs the instruction and reports back (for example "every
 *     weekday at 9, summarise last night's failed deploys"). It may propose a
 *     change, which then waits for a person's approval like any proposal.
 *   - a "watch" checks something read-only (for example "every 15 minutes,
 *     tell me if production's error rate is above 2%") and alerts the person
 *     only when the answer starts with ALERT.
 *
 * Routines never change anything on their own: a run never executes a write,
 * merge or deploy, and a routine can't create or change routines.
 */

export type AgentRoutineKind = "schedule" | "watch";
export type AgentRoutineCadence = "every_15_minutes" | "hourly" | "daily" | "weekdays" | "weekly";

export const AGENT_ROUTINE_CADENCES: Record<AgentRoutineKind, readonly AgentRoutineCadence[]> = {
  schedule: ["hourly", "daily", "weekdays", "weekly"],
  watch: ["every_15_minutes", "hourly", "daily"],
};

export const MAX_ROUTINES_PER_WORKSPACE = 20;
/** A routine pauses itself after this many failed runs in a row. */
export const MAX_ROUTINE_FAILURES = 3;
/** Model calls per run: enough to look at a few things and answer. */
export const ROUTINE_DECISION_STEPS = 4;
export const MAX_ROUTINE_NAME = 80;
export const MAX_ROUTINE_INSTRUCTION = 2000;

/** Tools that create or change routines. Routine runs and read-only modes may not use them. */
export const ROUTINE_WRITE_TOOLS: ReadonlySet<string> = new Set(["create_agent_routine", "manage_agent_routine"]);
export const ROUTINE_TOOLS: ReadonlySet<string> = new Set(["list_agent_routines", ...ROUTINE_WRITE_TOOLS]);

export interface AgentRoutineSpec {
  kind: AgentRoutineKind;
  name: string;
  instruction: string;
  cadence: AgentRoutineCadence;
  /** Local time in `timezone` for daily, weekdays and weekly; minute past the hour for hourly. */
  atHour: number;
  atMinute: number;
  /** 0 = Sunday … 6 = Saturday; weekly only. */
  dayOfWeek: number;
  timezone: string;
}

export type RoutineSpecResult = { ok: true; spec: AgentRoutineSpec } | { ok: false; error: string };

function isTimeZone(value: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true; } catch { return false; }
}

function intIn(value: unknown, min: number, max: number, fallback: number): number | null {
  if (value === undefined) return fallback;
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/** Validates create_agent_routine arguments from the model. */
export function parseRoutineSpec(args: Record<string, unknown>): RoutineSpecResult {
  const kind = args.kind;
  if (kind !== "schedule" && kind !== "watch") return { ok: false, error: "routine_kind_invalid" };
  const name = typeof args.name === "string" ? args.name.replace(/\s+/g, " ").trim() : "";
  if (!name || name.length > MAX_ROUTINE_NAME) return { ok: false, error: "routine_name_invalid" };
  const instruction = typeof args.instruction === "string" ? args.instruction.trim() : "";
  if (!instruction || instruction.length > MAX_ROUTINE_INSTRUCTION) return { ok: false, error: "routine_instruction_invalid" };
  const cadence = args.cadence;
  if (typeof cadence !== "string" || !(AGENT_ROUTINE_CADENCES[kind] as readonly string[]).includes(cadence)) {
    return { ok: false, error: kind === "watch" ? "routine_cadence_invalid_for_watch" : "routine_cadence_invalid" };
  }
  const atHour = intIn(args.atHour, 0, 23, 9);
  const atMinute = intIn(args.atMinute, 0, 59, 0);
  const dayOfWeek = intIn(args.dayOfWeek, 0, 6, 1);
  if (atHour === null || atMinute === null || dayOfWeek === null) return { ok: false, error: "routine_time_invalid" };
  const timezone = args.timezone === undefined ? "UTC" : typeof args.timezone === "string" && args.timezone.length <= 64 && isTimeZone(args.timezone) ? args.timezone : null;
  if (!timezone) return { ok: false, error: "routine_timezone_invalid" };
  return { ok: true, spec: { kind, name, instruction, cadence: cadence as AgentRoutineCadence, atHour, atMinute, dayOfWeek, timezone } };
}

const DAY_MS = 86_400_000;

/** Wall-clock parts of `instant` in `timeZone`. */
function zonedParts(instant: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(instant);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { year: Number(get("year")), month: Number(get("month")), day: Number(get("day")), hour: Number(get("hour")), minute: Number(get("minute")), weekday };
}

/** The UTC instant at which the clock in `timeZone` reads the given local time. */
function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // Two passes settle the offset, including across a daylight-saving change.
  let instant = guess;
  for (let pass = 0; pass < 2; pass += 1) {
    const local = zonedParts(new Date(instant), timeZone);
    const shown = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    instant += guess - shown;
  }
  return new Date(instant);
}

/** The first run strictly after `after`. */
export function nextRoutineRunAt(spec: Pick<AgentRoutineSpec, "cadence" | "atHour" | "atMinute" | "dayOfWeek" | "timezone">, after: Date): Date {
  const afterMs = after.getTime();
  if (spec.cadence === "every_15_minutes") {
    const step = 15 * 60_000;
    return new Date(Math.floor(afterMs / step) * step + step);
  }
  if (spec.cadence === "hourly") {
    const hourStart = Math.floor(afterMs / 3_600_000) * 3_600_000;
    const candidate = hourStart + spec.atMinute * 60_000;
    return new Date(candidate > afterMs ? candidate : candidate + 3_600_000);
  }
  for (let offset = 0; offset <= 8; offset += 1) {
    const local = zonedParts(new Date(afterMs + offset * DAY_MS), spec.timezone);
    if (spec.cadence === "weekdays" && (local.weekday === 0 || local.weekday === 6)) continue;
    if (spec.cadence === "weekly" && local.weekday !== spec.dayOfWeek) continue;
    const candidate = zonedTimeToUtc(local.year, local.month, local.day, spec.atHour, spec.atMinute, spec.timezone);
    if (candidate.getTime() > afterMs) return candidate;
  }
  // Unreachable for valid specs; fall back to a day later rather than never.
  return new Date(afterMs + DAY_MS);
}

/** Plain words for a routine's cadence, e.g. "Every weekday at 09:00 (America/New_York)". */
export function describeRoutineCadence(spec: Pick<AgentRoutineSpec, "cadence" | "atHour" | "atMinute" | "dayOfWeek" | "timezone">): string {
  const time = `${String(spec.atHour).padStart(2, "0")}:${String(spec.atMinute).padStart(2, "0")}`;
  const zone = spec.timezone === "UTC" ? "UTC" : spec.timezone;
  switch (spec.cadence) {
    case "every_15_minutes": return "Every 15 minutes";
    case "hourly": return spec.atMinute === 0 ? "Every hour" : `Every hour at ${spec.atMinute} past`;
    case "daily": return `Every day at ${time} (${zone})`;
    case "weekdays": return `Every weekday at ${time} (${zone})`;
    case "weekly": return `Every ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][spec.dayOfWeek]} at ${time} (${zone})`;
  }
}

/** The prompt one run of a routine sends, as the person's request. */
export function routineRunPrompt(spec: Pick<AgentRoutineSpec, "kind" | "name" | "instruction">): string {
  return spec.kind === "watch"
    ? `Scheduled watch "${spec.name}": ${spec.instruction}\n\nCheck this now using read-only tools. Start your reply with "ALERT:" only if it needs my attention, otherwise start with "OK:". Then say in one or two sentences what you found.`
    : `Scheduled task "${spec.name}": ${spec.instruction}\n\nDo this now. If it needs a change, propose it for my approval instead of assuming it happened.`;
}

/** A watch alerts only when its answer starts with ALERT. Anything else is a quiet OK. */
export function watchVerdict(reply: string): "alert" | "ok" {
  return /^\s*\**\s*ALERT\b/i.test(reply) ? "alert" : "ok";
}
