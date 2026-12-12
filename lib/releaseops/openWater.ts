/**
 * Open water: when changes can go out, drawn as one band per environment across a week at true time.
 * Light stretches are open change windows, dark ones are closed, solid blocks are freezes. On top sit the
 * deploys that went out and the ones V19 turned away, each exactly where it happened. The bands come
 * from the same decision the release gate uses (evaluateChangeWindow), sampled across the week, so the
 * picture can never disagree with the gate. Pure layout: no I/O, no clock of its own.
 */
import { evaluateChangeWindow, parseChangeWindowRule } from "./environmentChangeWindow";
import { GATE_REASON_LABEL } from "./gateRefusalSummary";
import { buildCloseUp, closeUpSpan, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

export interface OwEnvironment { id: string; name: string; tier?: string; changeWindowRuleJson: unknown }
/** `at` is when it finished. The rest is read only by the close-up of one deploy; each is drawn only when recorded. */
export interface OwDeploy { environmentId: string; at: string; label?: string; id?: string; startedAt?: string; by?: string; via?: string; ref?: string; commit?: string; ticket?: string }
export interface OwRefusal { environmentId: string; at: string; reason: string; label?: string; id?: string; by?: string }
/** A planned change: a change request at the start of its window, or a deploy calendar slot (`until` is when the slot ends). */
export interface OwBooked { environmentId: string; at: string; label: string; until?: string; id?: string; by?: string; warn?: string }

/** What the server reads for the picture; null parts could not be read and are left undrawn. */
export interface OpenWaterData { environments: OwEnvironment[]; deploys: OwDeploy[] | null; refusals: OwRefusal[] | null; readAt: string }

export type OwState = "open" | "closed" | "frozen";
export interface OwSegment { id: string; state: OwState; x0: number; x1: number; from: string; to: string; reason?: string }
/** `x2` is where a booked slot ends; a booked mark without it is a single point. */
export interface OwMark { id: string; kind: "out" | "refused" | "booked"; x: number; y: number; title: string; x2?: number }
/** What one mark or stretch opens: the single recorded actions behind it. Turned into a close-up by owCloseUp. */
export interface OwDetail { title: string; kicker: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: Array<CloseUpFact | false> }
export interface OwBand {
  id: string; name: string; rule: string; y: number; h: number; unreadable: boolean;
  segments: OwSegment[]; marks: OwMark[];
  /** What the gate says right now, in words. */
  now: string; nowState: OwState;
  out: number; refused: number;
}
export interface OwDay { x: number; w: number; label: string; today: boolean }
export interface OwScene {
  width: number; height: number; x0: number; x1: number; nowX: number; nowLabel: string;
  days: OwDay[]; bands: OwBand[]; hidden: number;
  headline: string; sub: string;
  refusals: Array<{ reason: string; label: string; count: number }>; refusedTotal: number; outTotal: number;
  details: Record<string, OwDetail>;
}
export const OW_MAX_STEPS = 12;

export const OW_MAX_BANDS = 6;
export const OW_STEP_MS = 15 * 60_000;
const DAY = 86_400_000;
const LABEL_W = 204;
const TOP = 46;
const BAND_H = 56;
const GAP = 22;

function span(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  return `${Math.round(hours / 24)} days`;
}
const fmt = (ms: number, timeZone?: string) => new Date(ms).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) });

/** "Mon to Thu", "Mon, Wed, Fri": consecutive days fold into a run. */
function weekdayRuns(days: readonly string[]): string {
  const order = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const on = order.map((d) => days.includes(d));
  const runs: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    if (!on[i]) continue;
    let j = i;
    while (j + 1 < 7 && on[j + 1]) j += 1;
    runs.push(j - i >= 2 ? `${order[i]} to ${order[j]}` : j > i ? `${order[i]}, ${order[j]}` : order[i]);
    i = j;
  }
  return runs.join(", ");
}

function ruleText(json: unknown): { text: string; unreadable: boolean } {
  const parsed = parseChangeWindowRule(json);
  if (parsed.kind === "none") return { text: "Always open", unreadable: false };
  if (parsed.kind === "unreadable") return { text: "Window rule can't be read", unreadable: true };
  const { rule } = parsed;
  if (rule.utcWindows.length === 0) return { text: "Always open, except freezes", unreadable: false };
  const days = rule.weekdays.length === 7 ? "Every day" : weekdayRuns(rule.weekdays);
  const first = rule.utcWindows[0];
  const more = rule.utcWindows.length > 1 ? ` +${rule.utcWindows.length - 1}` : "";
  return { text: `${days}, ${first.start} to ${first.end}${more}${rule.timeZone ? "" : " UTC"}`, unreadable: false };
}

export interface OwInput {
  environments: readonly OwEnvironment[]; deploys?: readonly OwDeploy[]; refusals?: readonly OwRefusal[]; booked?: readonly OwBooked[];
  now: Date; width: number;
  /** Start of the first day shown (the viewer's local midnight); the rail runs `days` days from it. */
  from: Date; days?: number;
  timeZone?: string;
}

export function buildOpenWater(input: OwInput): OwScene {
  const width = Math.max(560, Math.round(input.width));
  const days = Math.min(14, Math.max(1, input.days ?? 7));
  const from = input.from.getTime(); const to = from + days * DAY; const now = input.now.getTime();
  const x0 = LABEL_W; const x1 = width - 4;
  const tx = (t: number) => x0 + ((Math.min(Math.max(t, from), to) - from) / (to - from)) * (x1 - x0);
  const inside = (t: number) => Number.isFinite(t) && t >= from && t <= to;

  const dayList: OwDay[] = Array.from({ length: days }, (_, i) => {
    const start = from + i * DAY;
    return { x: tx(start), w: tx(start + DAY) - tx(start), label: new Date(start + DAY / 2).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", ...(input.timeZone ? { timeZone: input.timeZone } : {}) }), today: now >= start && now < start + DAY };
  });

  const shown = input.environments.slice(0, OW_MAX_BANDS);
  const details: Record<string, OwDetail> = {};
  const stateWord: Record<OwState, string> = { open: "Open window", closed: "Closed", frozen: "Frozen" };
  const bands: OwBand[] = shown.map((env, i) => {
    const y = TOP + i * (BAND_H + GAP);
    const parsed = parseChangeWindowRule(env.changeWindowRuleJson);
    const { text, unreadable } = ruleText(env.changeWindowRuleJson);
    const segments: OwSegment[] = [];
    if (!unreadable) {
      let current: { state: OwState; start: number; reason?: string } | null = null;
      for (let t = from; t < to; t += OW_STEP_MS) {
        const d = evaluateChangeWindow(parsed, new Date(t));
        const state: OwState = d.open ? "open" : d.reason === "freeze" ? "frozen" : "closed";
        const reason = !d.open && d.reason === "freeze" ? d.freezeReason : undefined;
        if (!current || current.state !== state || current.reason !== reason) {
          if (current) segments.push({ id: `seg:${env.id}:${segments.length}`, state: current.state, x0: tx(current.start), x1: tx(t), from: new Date(current.start).toISOString(), to: new Date(t).toISOString(), reason: current.reason });
          current = { state, start: t, reason };
        }
      }
      if (current) segments.push({ id: `seg:${env.id}:${segments.length}`, state: current.state, x0: tx(current.start), x1: tx(to), from: new Date(current.start).toISOString(), to: new Date(to).toISOString(), reason: current.reason });
    }
    // Marks sit on a few fixed rows so near-simultaneous ones don't hide each other; the row is stable per mark.
    const lane = (k: number, rows: number, pad: number) => y + pad + (k % rows) * ((BAND_H - pad * 2) / Math.max(1, rows - 1));
    const marks: OwMark[] = [];
    const outs = (input.deploys ?? []).filter((d) => d.environmentId === env.id && inside(Date.parse(d.at))).sort((a, b) => a.at.localeCompare(b.at));
    const gateAt = (t: number) => { const seg = segments.find((x) => Date.parse(x.from) <= t && t < Date.parse(x.to)); return seg ? (seg.state === "frozen" && seg.reason ? `Frozen: ${seg.reason}` : stateWord[seg.state]) : ""; };
    outs.forEach((d, k) => {
      const id = `out:${d.id ?? `${env.id}:${k}`}`;
      marks.push({ id, kind: "out", x: tx(Date.parse(d.at)), y: lane(k, 4, 12), title: `${d.label ?? "A deploy"} went out, ${fmt(Date.parse(d.at), input.timeZone)}` });
      const via = d.via === "agent" ? "the V19 Agent" : d.via === "desktop" ? "the desktop app" : "";
      details[id] = { kicker: "One deploy", title: `${d.label ?? "A deploy"} went out to ${env.name}`, tone: "ok", steps: [
        ...(d.startedAt ? [{ at: d.startedAt, label: "Deploy started", by: [d.by, via && `from ${via}`].filter(Boolean).join(", ") || undefined }] : []),
        { at: d.at, label: "Finished, change is live", tone: "ok" as const },
      ], facts: [
        { label: "Environment", value: env.name }, !!d.ref && { label: "Source", value: d.ref as string }, !!d.commit && { label: "Commit", value: (d.commit as string).slice(0, 12), mono: true },
        !!d.ticket && { label: "Ticket", value: d.ticket as string }, { label: "Gate then", value: gateAt(Date.parse(d.startedAt ?? d.at)) }, !!d.id && { label: "Record", value: d.id as string, mono: true },
      ] };
    });
    const refs = (input.refusals ?? []).filter((r) => r.environmentId === env.id && inside(Date.parse(r.at))).sort((a, b) => a.at.localeCompare(b.at));
    refs.forEach((r, k) => {
      const id = `ref:${r.id ?? `${env.id}:${k}`}`;
      const why = GATE_REASON_LABEL[r.reason] ?? "Refused at a release gate";
      marks.push({ id, kind: "refused", x: tx(Date.parse(r.at)), y: lane(k, 3, 14), title: `${r.label ?? "A deploy"} refused, ${fmt(Date.parse(r.at), input.timeZone)}: ${why.toLowerCase()}` });
      details[id] = { kicker: "One refusal", title: `${r.label ?? "A deploy"} was turned away from ${env.name}`, tone: "bad", steps: [{ at: r.at, label: "Refused at the release gate", by: r.by, note: `${why}. Nothing was changed.`, tone: "bad" }], facts: [
        { label: "Environment", value: env.name }, { label: "Reason", value: why }, { label: "Gate then", value: gateAt(Date.parse(r.at)) }, !!r.id && { label: "Record", value: r.id as string, mono: true },
      ] };
    });
    (input.booked ?? []).filter((b) => b.environmentId === env.id && inside(Date.parse(b.at)) && Date.parse(b.until ?? b.at) >= now).forEach((b, k) => {
      const id = `book:${b.id ?? `${env.id}:${k}`}`;
      const until = b.until ? Date.parse(b.until) : NaN;
      const x2 = Number.isFinite(until) ? tx(until) : undefined;
      const when = Number.isFinite(until) ? `${fmt(Date.parse(b.at), input.timeZone)} to ${fmt(until, input.timeZone)}` : fmt(Date.parse(b.at), input.timeZone);
      marks.push({ id, kind: "booked", x: tx(Date.parse(b.at)), y: y + BAND_H - 12, ...(x2 !== undefined ? { x2 } : {}), title: `${b.label} is booked for ${when}${b.by ? ` by ${b.by}` : ""}${b.warn ? `. ${b.warn}` : ""}` });
      const started = Date.parse(b.at) < now;
      details[id] = { kicker: b.until ? "One booked slot" : "One booked change", title: `${b.label} is booked for ${env.name}`, tone: b.warn ? "wait" : "none", steps: [
        { at: b.at, label: b.until ? "Slot starts" : "Booked to go out", by: b.by, note: b.warn ?? "It still passes the release gate at that moment.", planned: !started },
        ...(b.until ? [{ at: b.until, label: "Slot ends", planned: true }] : []),
      ], facts: [{ label: "Environment", value: env.name }, started ? { label: "Ends in", value: closeUpSpan(until - now) } : { label: "Starts in", value: closeUpSpan(Date.parse(b.at) - now) }, { label: "Gate then", value: gateAt(Math.max(Date.parse(b.at), now)) }, !!b.by && { label: "Booked by", value: b.by as string }] };
    });
    // A stretch opens everything that happened inside it, in order.
    for (const seg of segments) {
      const a = Date.parse(seg.from); const b = Date.parse(seg.to);
      const within = [
        ...outs.filter((d) => Date.parse(d.at) >= a && Date.parse(d.at) < b).map((d): CloseUpStepInput => ({ at: d.at, label: `${d.label ?? "A deploy"} went out`, by: d.by, tone: "ok" })),
        ...refs.filter((r) => Date.parse(r.at) >= a && Date.parse(r.at) < b).map((r): CloseUpStepInput => ({ at: r.at, label: `${r.label ?? "A deploy"} refused`, by: r.by, note: GATE_REASON_LABEL[r.reason] ?? "Refused at a release gate", tone: "bad" })),
      ].sort((p, q) => (p.at as string).localeCompare(q.at as string));
      const kept = within.slice(-OW_MAX_STEPS);
      const word = seg.state === "open" ? "opened" : seg.state === "frozen" ? "froze" : "closed";
      const endWord = seg.state === "open" ? "closes" : seg.state === "frozen" ? "thaws" : "opens";
      details[seg.id] = { kicker: seg.state === "open" ? "One open window" : seg.state === "frozen" ? "One freeze" : "One closed stretch", title: `${env.name} · ${stateWord[seg.state].toLowerCase()}${seg.reason ? ` · ${seg.reason}` : ""}`, tone: seg.state === "frozen" ? "wait" : "none", steps: [
        a <= from ? { at: seg.from, label: `Already ${seg.state === "open" ? "open" : seg.state} where this picture starts` } : { at: seg.from, label: `${env.name} ${word}` },
        ...kept,
        b >= to ? { at: seg.to, label: `Still ${seg.state === "open" ? "open" : seg.state} where this picture ends`, planned: true } : { at: seg.to, label: `${env.name} ${endWord}`, planned: b > now },
      ], facts: [
        { label: "Rule", value: text }, a > from && b < to && { label: "Length", value: closeUpSpan(b - a) },
        { label: "Went out", value: String(within.filter((w) => w.tone === "ok").length) }, { label: "Refused", value: String(within.filter((w) => w.tone === "bad").length) },
        within.length > kept.length && { label: "Shown", value: `The last ${kept.length} of ${within.length} actions` },
        a <= now && now < b && { label: seg.state === "open" ? "Open for" : "Ends in", value: closeUpSpan(b - now) },
      ] };
    }

    const d = evaluateChangeWindow(parsed, input.now);
    const nowState: OwState = d.open ? "open" : d.reason === "freeze" ? "frozen" : "closed";
    const nowText = unreadable ? "Deploys are refused until the rule is fixed"
      : d.open ? (d.closesAt ? `Open for ${span(Date.parse(d.closesAt) - now)} more` : "Open")
      : d.reason === "freeze" ? `Frozen for ${span(Date.parse(d.freezeEndsAt) - now)} more: ${d.freezeReason}`
      : d.nextOpen ? `Closed. Opens in ${span(Date.parse(d.nextOpen.startUtc) - now)}` : "Closed, with no opening ahead";
    return { id: env.id, name: env.name, rule: text, y, h: BAND_H, unreadable, segments, marks, now: nowText, nowState: unreadable ? "closed" : nowState, out: outs.length, refused: refs.length };
  });

  const counts = new Map<string, number>();
  const shownIds = new Set(shown.map((e) => e.id));
  for (const r of input.refusals ?? []) if (shownIds.has(r.environmentId) && inside(Date.parse(r.at))) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
  const refusals = [...counts.entries()].map(([reason, count]) => ({ reason, label: GATE_REASON_LABEL[reason] ?? "Other", count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  const refusedTotal = refusals.reduce((sum, r) => sum + r.count, 0);
  const outTotal = bands.reduce((sum, b) => sum + b.out, 0);

  const frozen = bands.filter((b) => b.nowState === "frozen");
  const closed = bands.filter((b) => b.nowState === "closed");
  const headline = bands.length === 0 ? "No environments yet"
    : frozen.length > 0 ? `${frozen.map((b) => b.name).slice(0, 2).join(" and ")}${frozen.length > 2 ? ` and ${frozen.length - 2} more` : ""} ${frozen.length === 1 ? "is" : "are"} frozen`
    : closed.length === 0 ? "Every environment is open for changes"
    : `${closed.map((b) => b.name).slice(0, 2).join(" and ")}${closed.length > 2 ? ` and ${closed.length - 2} more` : ""} ${closed.length === 1 ? "is" : "are"} closed right now`;
  const lead = frozen[0] ?? closed[0];
  const sub = lead ? `${lead.name}: ${lead.now}.` : refusedTotal > 0 ? `${refusedTotal} ${refusedTotal === 1 ? "deploy was" : "deploys were"} turned away in these ${days} days.` : "Nothing was turned away in these days.";
  const height = TOP + Math.max(1, bands.length) * (BAND_H + GAP) + 14;
  return { width, height, x0, x1, nowX: tx(now), nowLabel: new Date(now).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...(input.timeZone ? { timeZone: input.timeZone } : {}) }), days: dayList, bands, hidden: input.environments.length - shown.length, headline, sub, refusals, refusedTotal, outTotal, details };
}

/**
 * Where a slot could start when the picked stretch is an open window that has not ended: the stretch's
 * own start, or the next quarter hour at least 15 minutes from now when it is already under way. Null
 * for a closed or frozen stretch, a stretch in the past, or one with no quarter hour left. The booking
 * form and the server check the slot again; this only chooses what the form starts with.
 */
export function owBookable(scene: OwScene, id: string, now: Date): { environmentId: string; startsAt: string } | null {
  if (!id.startsWith("seg:")) return null;
  for (const band of scene.bands) {
    const seg = band.segments.find((x) => x.id === id);
    if (!seg) continue;
    if (seg.state !== "open") return null;
    const soonest = Math.ceil((now.getTime() + OW_STEP_MS) / OW_STEP_MS) * OW_STEP_MS;
    const start = Math.max(Date.parse(seg.from), soonest);
    return start < Date.parse(seg.to) ? { environmentId: band.id, startsAt: new Date(start).toISOString() } : null;
  }
  return null;
}

/** The close-up of one mark or stretch of the scene, with every time to the second; null when the id is not on it. */
export function owCloseUp(scene: OwScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  return d ? buildCloseUp({ id, title: d.title, kicker: d.kicker, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone }) : null;
}
