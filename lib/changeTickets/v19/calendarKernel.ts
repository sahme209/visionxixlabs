/**
 * The change calendar: for each environment, when deploys are allowed (change windows), when they are
 * refused (freezes), which changes are booked (V19 change tickets, and Jira or ServiceNow tickets that
 * carry a window) and which deploys actually ran. Conflicts are found from the same rules the deploy
 * gates enforce, so the calendar never says a slot is free when a deploy there would be refused.
 * Pure: no I/O, no clock reads.
 */
import { freezesBetween, parseChangeWindowRule, windowsBetween } from "@/lib/releaseops/environmentChangeWindow";

const DAY = 86_400_000;
export const MAX_CALENDAR_DAYS = 42;
export const OPEN_STATES = ["awaiting_approval", "approved"] as const;

export interface Span { start: number; end: number }
export interface CalEnvironment { id: string; slug: string; name: string; production: boolean; changeWindowRule: unknown }
export interface CalTicket { id: string; key: string; title: string; environmentId: string; state: string; risk: string; windowStart: Date; windowEnd: Date; requestedBy: string }
export interface CalExternalTicket { key: string; provider: string; environmentSlug: string | null; state: string; windowStart: Date; windowEnd: Date }
export interface CalDeploy { id: string; environmentId: string; repositoryFullName: string; startedAt: Date; finishedAt: Date | null; status: string; conclusion: string | null; changeTicket: string | null }

export type ConflictKind = "freeze" | "outside_window" | "overlap";
export interface Conflict { kind: ConflictKind; ticketKey: string; environmentId: string; otherKey?: string; text: string }

export const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const span = (s: Date, e: Date): Span => ({ start: s.getTime(), end: e.getTime() });
const iso = (t: number) => new Date(t).toISOString();

/** Parsed environment rule as concrete spans over [from, from + days). */
export function environmentSpans(rule: unknown, from: number, days: number): { windows: Span[] | null; freezes: Array<Span & { reason: string }>; unreadable: boolean } {
  const parsed = parseChangeWindowRule(rule);
  if (parsed.kind === "none") return { windows: null, freezes: [], unreadable: false };
  if (parsed.kind === "unreadable") return { windows: [], freezes: [], unreadable: true };
  return {
    windows: windowsBetween(parsed.rule, from, days),
    freezes: freezesBetween(parsed.rule, from, days).map((f) => ({ start: Date.parse(f.startUtc), end: Date.parse(f.endUtc), reason: f.reason })),
    unreadable: false,
  };
}

/** Parts of `s` not covered by any window (whole of `s` when windows is an empty list). */
function uncovered(s: Span, windows: Span[] | null): boolean {
  if (windows === null) return false;
  let cursor = s.start;
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    if (w.end <= cursor) continue;
    if (w.start > cursor) return true;
    cursor = w.end;
    if (cursor >= s.end) return false;
  }
  return cursor < s.end;
}

/** Facts about one booking against its environment's rule and the other bookings there. */
export function bookingFacts(s: Span, env: { windows: Span[] | null; freezes: Array<Span & { reason: string }>; unreadable: boolean }, others: Array<Span & { key: string }>) {
  const freeze = env.freezes.find((f) => overlaps(f, s)) ?? null;
  return {
    freeze: freeze ? freeze.reason : env.unreadable ? "the change window rule can't be read" : null,
    outsideWindows: !env.unreadable && uncovered(s, env.windows),
    overlapping: others.filter((o) => overlaps(o, s)),
  };
}

export function buildCalendar(input: { environments: CalEnvironment[]; tickets: CalTicket[]; external: CalExternalTicket[]; deploys: CalDeploy[]; from: Date; days: number }) {
  const days = Math.max(1, Math.min(MAX_CALENDAR_DAYS, Math.floor(input.days)));
  const from = input.from.getTime(), to = from + days * DAY;
  const range: Span = { start: from, end: to };
  const conflicts: Conflict[] = [];
  const environments = input.environments.map((e) => {
    // Rules are expanded a day either side so windows crossing the edges show.
    const spans = environmentSpans(e.changeWindowRule, from - DAY, days + 2);
    const tickets = input.tickets.filter((t) => t.environmentId === e.id && overlaps(span(t.windowStart, t.windowEnd), range));
    const open = tickets.filter((t) => (OPEN_STATES as readonly string[]).includes(t.state));
    for (const t of open) {
      const s = span(t.windowStart, t.windowEnd);
      const f = bookingFacts(s, spans, open.filter((o) => o.id !== t.id).map((o) => ({ ...span(o.windowStart, o.windowEnd), key: o.key })));
      if (f.freeze) conflicts.push({ kind: "freeze", ticketKey: t.key, environmentId: e.id, text: `${t.key} overlaps a freeze on ${e.name} (${f.freeze}). Deploys under it are refused while the freeze lasts.` });
      if (f.outsideWindows) conflicts.push({ kind: "outside_window", ticketKey: t.key, environmentId: e.id, text: `Part of ${t.key}'s window is outside ${e.name}'s change windows, so deploys then are refused.` });
      for (const o of f.overlapping) if (t.key < o.key) conflicts.push({ kind: "overlap", ticketKey: t.key, otherKey: o.key, environmentId: e.id, text: `${t.key} and ${o.key} are booked on ${e.name} at the same time.` });
    }
    const external = input.external.filter((x) => x.environmentSlug === e.slug && overlaps(span(x.windowStart, x.windowEnd), range));
    return {
      id: e.id, slug: e.slug, name: e.name, production: e.production, ruleUnreadable: spans.unreadable,
      windows: spans.windows === null ? null : spans.windows.map((w) => ({ start: iso(w.start), end: iso(w.end) })),
      freezes: spans.freezes.map((f) => ({ start: iso(f.start), end: iso(f.end), reason: f.reason })),
      tickets: tickets.map((t) => ({ id: t.id, key: t.key, title: t.title, state: t.state, risk: t.risk, start: t.windowStart.toISOString(), end: t.windowEnd.toISOString(), requestedBy: t.requestedBy })),
      external: external.map((x) => ({ key: x.key, provider: x.provider, state: x.state, start: x.windowStart.toISOString(), end: x.windowEnd.toISOString() })),
      deploys: input.deploys.filter((d) => d.environmentId === e.id && overlaps({ start: d.startedAt.getTime(), end: (d.finishedAt ?? d.startedAt).getTime() + 1 }, range))
        .map((d) => ({ id: d.id, repository: d.repositoryFullName, start: d.startedAt.toISOString(), end: d.finishedAt?.toISOString() ?? null, status: d.status, conclusion: d.conclusion, changeTicket: d.changeTicket })),
    };
  });
  return { from: iso(from), to: iso(to), days, environments, conflicts };
}

export interface SlotHistory { at: Date; failed: boolean }
export interface Slot { start: string; end: string; failureNote: string | null }
const STEP = 30 * 60_000;
/** Deploys needed in an hour of the day before V19 says anything about how that hour went. */
export const MIN_HOUR_SAMPLES = 5;

/**
 * Free slots of `minutes` on one environment over the next `days`: inside a change window (when the
 * environment has windows), outside every freeze, and clear of other open bookings. One slot per free
 * stretch, earliest first. `quietest` is the free slot whose hour of day (UTC) had the lowest share of
 * failed deploys here in the history given, when that hour has at least MIN_HOUR_SAMPLES deploys and
 * is strictly better than the earliest slot's hour; otherwise null (no claim without data).
 */
export function findSlots(input: { changeWindowRule: unknown; minutes: number; from: Date; days: number; booked: Span[]; history: SlotHistory[]; limit?: number }): { slots: Slot[]; quietest: Slot | null; ruleUnreadable: boolean } {
  const minutes = Math.max(15, Math.min(24 * 60, Math.floor(input.minutes)));
  const days = Math.max(1, Math.min(30, Math.floor(input.days)));
  const len = minutes * 60_000;
  const first = Math.ceil(input.from.getTime() / STEP) * STEP;
  const env = environmentSpans(input.changeWindowRule, first - DAY, days + 2);
  if (env.unreadable) return { slots: [], quietest: null, ruleUnreadable: true };
  const byHour = new Map<number, { n: number; failed: number }>();
  for (const h of input.history) { const k = h.at.getUTCHours(); const b = byHour.get(k) ?? { n: 0, failed: 0 }; b.n += 1; if (h.failed) b.failed += 1; byHour.set(k, b); }
  const rate = (t: number) => { const b = byHour.get(new Date(t).getUTCHours()); return b && b.n >= MIN_HOUR_SAMPLES ? b.failed / b.n : null; };
  const note = (t: number) => { const b = byHour.get(new Date(t).getUTCHours()); return b && b.n >= MIN_HOUR_SAMPLES ? `${b.failed} of ${b.n} deploys here starting at this hour (UTC) failed` : null; };
  const fits = (s: Span) => (env.windows === null || env.windows.some((w) => w.start <= s.start && s.end <= w.end)) && !env.freezes.some((f) => overlaps(f, s)) && !input.booked.some((b) => overlaps(b, s));
  const limit = Math.max(1, Math.min(10, input.limit ?? 5));
  const slots: Slot[] = [];
  let quiet: { t: number; r: number } | null = null;
  let inStretch = false;
  for (let t = first; t < first + days * DAY; t += STEP) {
    const s = { start: t, end: t + len };
    if (!fits(s)) { inStretch = false; continue; }
    const r = rate(t);
    if (r !== null && (!quiet || r < quiet.r)) quiet = { t, r };
    if (inStretch) continue;
    inStretch = true;
    if (slots.length < limit) slots.push({ start: iso(t), end: iso(t + len), failureNote: note(t) });
  }
  const earliestRate = slots.length ? rate(Date.parse(slots[0].start)) : null;
  const quietest = quiet && (earliestRate === null || quiet.r < earliestRate) && iso(quiet.t) !== slots[0]?.start
    ? { start: iso(quiet.t), end: iso(quiet.t + len), failureNote: note(quiet.t) } : null;
  return { slots, quietest, ruleUnreadable: false };
}

/* ---------- Calendar feed (iCalendar, RFC 5545) ---------- */

export interface FeedEvent { uid: string; start: Date; end: Date; summary: string; description: string; tentative?: boolean }

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Lines longer than 75 octets are folded with CRLF + space (RFC 5545 3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "", n = 0;
  for (const ch of line) {
    const w = new TextEncoder().encode(ch).length;
    if (n + w > (out.length ? 74 : 75)) { out.push(cur); cur = ""; n = 0; }
    cur += ch; n += w;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function renderIcs(name: string, events: FeedEvent[], now: Date): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//V19//Change calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(name)}`, "X-PUBLISHED-TTL:PT1H"];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${icsDate(now)}`, `DTSTART:${icsDate(e.start)}`, `DTEND:${icsDate(e.end)}`,
      `SUMMARY:${icsText(e.summary)}`, `DESCRIPTION:${icsText(e.description)}`, `STATUS:${e.tentative ? "TENTATIVE" : "CONFIRMED"}`, "TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
