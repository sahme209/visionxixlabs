/**
 * Reads the five-field cron schedules in vercel.json (UTC) and answers "when should this job have
 * last run" and "when does it run next". Pure: no I/O. Supports `*`, `*\/n`, `a`, `a-b`, `a-b/n`
 * and comma lists, which covers every schedule V19 uses. Day-of-month and day-of-week combine the
 * standard way: when both are restricted, either may match.
 */

type Field = { values: Set<number>; any: boolean };

const RANGES: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];

function parseField(raw: string, [lo, hi]: [number, number]): Field | null {
  const values = new Set<number>();
  for (const part of raw.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) return null;
    const step = m[4] ? Number(m[4]) : 1;
    if (step < 1) return null;
    let from = lo, to = hi;
    if (m[1] !== "*") {
      from = Number(m[2]);
      to = m[3] !== undefined ? Number(m[3]) : m[4] ? hi : from;
    }
    if (from < lo || to > hi || from > to) return null;
    for (let v = from; v <= to; v += step) values.add(v === 7 && hi === 6 ? 0 : v);
  }
  return { values, any: raw.trim() === "*" };
}

export interface CronSchedule { minute: Field; hour: Field; dom: Field; month: Field; dow: Field; source: string }

export function parseCronSchedule(source: string): CronSchedule | null {
  const parts = source.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const fields = parts.map((p, i) => parseField(p, RANGES[i]));
  if (fields.some((f) => f === null)) return null;
  const [minute, hour, dom, month, dow] = fields as Field[];
  return { minute, hour, dom, month, dow, source };
}

function matches(s: CronSchedule, d: Date): boolean {
  if (!s.minute.values.has(d.getUTCMinutes()) || !s.hour.values.has(d.getUTCHours()) || !s.month.values.has(d.getUTCMonth() + 1)) return false;
  const domOk = s.dom.values.has(d.getUTCDate());
  const dowOk = s.dow.values.has(d.getUTCDay());
  if (s.dom.any && s.dow.any) return true;
  if (s.dom.any) return dowOk;
  if (s.dow.any) return domOk;
  return domOk || dowOk;
}

const MINUTE = 60_000;
/** Far enough to find a monthly schedule's last run. */
const SEARCH_MINUTES = 32 * 24 * 60;

/** The latest scheduled time at or before `at`, or null when none in the last 32 days. */
export function previousRun(s: CronSchedule, at: Date): Date | null {
  let t = Math.floor(at.getTime() / MINUTE) * MINUTE;
  for (let i = 0; i < SEARCH_MINUTES; i++, t -= MINUTE) if (matches(s, new Date(t))) return new Date(t);
  return null;
}

/** The first scheduled time strictly after `at`, or null when none in the next 32 days. */
export function nextRun(s: CronSchedule, at: Date): Date | null {
  let t = Math.floor(at.getTime() / MINUTE) * MINUTE + MINUTE;
  for (let i = 0; i < SEARCH_MINUTES; i++, t += MINUTE) if (matches(s, new Date(t))) return new Date(t);
  return null;
}

export type Cadence = "every_minute" | "minutes" | "hourly" | "daily" | "weekly_or_less";

/** How often the job runs, for grouping on the page. */
export function cadenceOf(s: CronSchedule): Cadence {
  const perHour = s.minute.values.size;
  const hours = s.hour.values.size;
  if (perHour === 60 && hours === 24) return "every_minute";
  if (perHour > 1 && hours === 24) return "minutes";
  if (hours === 24) return "hourly";
  if (s.dom.any && s.dow.any) return "daily";
  return "weekly_or_less";
}

/** Plain words for a schedule, in UTC: "Every 5 minutes", "Hourly at :05", "Daily at 06:40 UTC". */
export function describeSchedule(s: CronSchedule): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = [...s.minute.values].sort((a, b) => a - b);
  const hours = [...s.hour.values].sort((a, b) => a - b);
  const cadence = cadenceOf(s);
  if (cadence === "every_minute") return "Every minute";
  if (cadence === "minutes") {
    const step = minutes.length > 1 ? minutes[1] - minutes[0] : 60;
    const even = minutes.every((m, i) => i === 0 || m - minutes[i - 1] === step);
    return even ? `Every ${step} minutes` : `${minutes.length} times an hour`;
  }
  if (cadence === "hourly") return minutes.length === 1 ? `Hourly at :${two(minutes[0])}` : `${minutes.length} times an hour`;
  const time = hours.length === 1 && minutes.length === 1 ? `${two(hours[0])}:${two(minutes[0])} UTC` : "several times a day";
  if (cadence === "daily") return `Daily at ${time}`;
  if (!s.dow.any && s.dom.any) {
    const days = [...s.dow.values].sort((a, b) => a - b);
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    if (days.join() === "1,2,3,4,5") return `Weekdays at ${time}`;
    return `${days.map((d) => names[d]).join(", ")} at ${time}`;
  }
  if (!s.dom.any && s.dow.any && s.dom.values.size === 1) return `Monthly on day ${[...s.dom.values][0]} at ${time}`;
  return `On schedule ${s.source} (UTC)`;
}
