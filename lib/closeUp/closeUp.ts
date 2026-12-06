/**
 * Close-up: the smallest grain of a picture. Any mark on a V19 picture (a loan, a deploy dot, a refusal
 * tick, a day of spend) can open one, and it says exactly what happened, step by step, to the second:
 * who did it, when, how long after the step before, and the facts recorded with it. Pure: no I/O and no
 * clock of its own. Each picture's kernel builds its own close-ups from the records it already reads, so
 * nothing here is estimated; a step with no recorded time says so. Drawn by closeUpRender.ts.
 */

export type CloseUpTone = "none" | "ok" | "wait" | "bad";
/** done = happened and recorded; now = where things stand; next = still to come (with or without a set time); missing = happened, but no time was recorded. */
export type CloseUpStepState = "done" | "now" | "next" | "missing";

export interface CloseUpStepInput {
  /** ISO time of the step; null or absent when no time was recorded. */
  at?: string | null;
  label: string;
  /** Who or what did it, in the picture's own words ("Dana Park", "V19, by itself"). */
  by?: string;
  note?: string;
  tone?: CloseUpTone;
  /** A step in the future that V19 will take by itself, such as taking a role back. */
  planned?: boolean;
}

export interface CloseUpStep {
  label: string; by: string | null; note: string | null; tone: CloseUpTone; state: CloseUpStepState;
  /** "14:40:12" in the viewer's zone, or null when no time was recorded. */
  time: string | null;
  /** "Wed 9 Dec", shown only where the day changes. */
  day: string | null;
  /** "+3 min 12 s" since the step before; null on the first step or when either time is missing. */
  gap: string | null;
  at: string | null;
}

export interface CloseUpFact { label: string; value: string; mono?: boolean }

export interface CloseUpInput {
  id: string; title: string; kicker?: string; tone?: CloseUpTone;
  steps: readonly CloseUpStepInput[];
  facts?: readonly (CloseUpFact | null | undefined | false)[];
  now: Date; timeZone?: string;
}

export interface CloseUp {
  id: string; title: string; kicker: string | null; tone: CloseUpTone;
  steps: CloseUpStep[]; facts: CloseUpFact[];
  /** "3 steps over 1 h 2 min 5 s", or null when fewer than two steps carry a time. */
  span: string | null;
}

/** "45 s", "3 min 12 s", "1 h 2 min 5 s", "2 d 3 h". Exact, never rounded up to the next unit. */
export function closeUpSpan(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86_400); const h = Math.floor((total % 86_400) / 3600); const m = Math.floor((total % 3600) / 60); const s = total % 60;
  if (d > 0) return h > 0 ? `${d} d ${h} h` : `${d} d`;
  const parts = [h > 0 ? `${h} h` : "", m > 0 ? `${m} min` : "", s > 0 || (h === 0 && m === 0) ? `${s} s` : ""].filter(Boolean);
  return parts.join(" ");
}

export function closeUpClock(d: Date, timeZone?: string): string {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) });
}

export function closeUpDay(d: Date, timeZone?: string): string {
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(timeZone ? { timeZone } : {}) }).replace(",", "");
}

/** "Wed 9 Dec, 14:40:12": one exact moment as a fact value. */
export function closeUpMoment(iso: string | null | undefined, timeZone?: string): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "Not recorded";
  const d = new Date(t);
  return `${closeUpDay(d, timeZone)}, ${closeUpClock(d, timeZone)}`;
}

export function buildCloseUp(input: CloseUpInput): CloseUp {
  const now = input.now.getTime();
  // Steps with a time run in time order; steps without one keep the place the picture gave them.
  const timed = input.steps.map((s, i) => ({ s, i, t: s.at ? Date.parse(s.at) : NaN }));
  const ordered = [...timed].sort((a, b) => (Number.isFinite(a.t) && Number.isFinite(b.t) ? a.t - b.t || a.i - b.i : a.i - b.i));
  let lastT: number | null = null; let lastDay: string | null = null;
  const steps: CloseUpStep[] = ordered.map(({ s, t }) => {
    const has = Number.isFinite(t);
    const d = has ? new Date(t) : null;
    const day = d ? closeUpDay(d, input.timeZone) : null;
    const gap = has && lastT !== null && t >= lastT ? `+${closeUpSpan(t - lastT)}` : null;
    const state: CloseUpStepState = !has ? (s.planned ? "next" : "missing") : s.planned || t > now ? "next" : "done";
    const step: CloseUpStep = { label: s.label, by: s.by ?? null, note: s.note ?? null, tone: s.tone ?? "none", state, time: d ? closeUpClock(d, input.timeZone) : null, day: day !== lastDay ? day : null, gap, at: d ? d.toISOString() : null };
    if (has) { lastT = t; lastDay = day; }
    return step;
  });
  // The last step that already happened is where things stand now.
  const lastDone = steps.map((s) => s.state).lastIndexOf("done");
  if (lastDone >= 0 && steps.some((s) => s.state === "next")) steps[lastDone] = { ...steps[lastDone], state: "now" };
  const times = ordered.map((o) => o.t).filter((t) => Number.isFinite(t));
  const span = times.length >= 2 ? `${steps.length} steps over ${closeUpSpan(Math.max(...times) - Math.min(...times))}` : null;
  const facts = (input.facts ?? []).filter((f): f is CloseUpFact => Boolean(f) && typeof f === "object" && (f as CloseUpFact).value.trim() !== "");
  return { id: input.id, title: input.title, kicker: input.kicker ?? null, tone: input.tone ?? "none", steps, facts, span };
}
