/**
 * Open water: when changes can go out, drawn as one band per environment across a week at true time.
 * Light stretches are open change windows, dark ones are closed, solid blocks are freezes. On top sit the
 * deploys that went out and the ones V19 turned away, each exactly where it happened. The bands come
 * from the same decision the release gate uses (evaluateChangeWindow), sampled across the week, so the
 * picture can never disagree with the gate. Pure layout: no I/O, no clock of its own.
 */
import { evaluateChangeWindow, parseChangeWindowRule } from "./environmentChangeWindow";
import { GATE_REASON_LABEL } from "./gateRefusalSummary";

export interface OwEnvironment { id: string; name: string; tier?: string; changeWindowRuleJson: unknown }
export interface OwDeploy { environmentId: string; at: string; label?: string }
export interface OwRefusal { environmentId: string; at: string; reason: string; label?: string }
export interface OwBooked { environmentId: string; at: string; label: string }

/** What the server reads for the picture; null parts could not be read and are left undrawn. */
export interface OpenWaterData { environments: OwEnvironment[]; deploys: OwDeploy[] | null; refusals: OwRefusal[] | null; readAt: string }

export type OwState = "open" | "closed" | "frozen";
export interface OwSegment { state: OwState; x0: number; x1: number; from: string; to: string; reason?: string }
export interface OwMark { kind: "out" | "refused" | "booked"; x: number; y: number; title: string }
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
}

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
          if (current) segments.push({ state: current.state, x0: tx(current.start), x1: tx(t), from: new Date(current.start).toISOString(), to: new Date(t).toISOString(), reason: current.reason });
          current = { state, start: t, reason };
        }
      }
      if (current) segments.push({ state: current.state, x0: tx(current.start), x1: tx(to), from: new Date(current.start).toISOString(), to: new Date(to).toISOString(), reason: current.reason });
    }
    // Marks sit on a few fixed rows so near-simultaneous ones don't hide each other; the row is stable per mark.
    const lane = (k: number, rows: number, pad: number) => y + pad + (k % rows) * ((BAND_H - pad * 2) / Math.max(1, rows - 1));
    const marks: OwMark[] = [];
    const outs = (input.deploys ?? []).filter((d) => d.environmentId === env.id && inside(Date.parse(d.at))).sort((a, b) => a.at.localeCompare(b.at));
    outs.forEach((d, k) => marks.push({ kind: "out", x: tx(Date.parse(d.at)), y: lane(k, 4, 12), title: `${d.label ?? "A deploy"} went out, ${fmt(Date.parse(d.at), input.timeZone)}` }));
    const refs = (input.refusals ?? []).filter((r) => r.environmentId === env.id && inside(Date.parse(r.at))).sort((a, b) => a.at.localeCompare(b.at));
    refs.forEach((r, k) => marks.push({ kind: "refused", x: tx(Date.parse(r.at)), y: lane(k, 3, 14), title: `${r.label ?? "A deploy"} refused, ${fmt(Date.parse(r.at), input.timeZone)}: ${(GATE_REASON_LABEL[r.reason] ?? "Refused at a release gate").toLowerCase()}` }));
    (input.booked ?? []).filter((b) => b.environmentId === env.id && inside(Date.parse(b.at)) && Date.parse(b.at) >= now).forEach((b) => marks.push({ kind: "booked", x: tx(Date.parse(b.at)), y: y + BAND_H - 12, title: `${b.label} is booked for ${fmt(Date.parse(b.at), input.timeZone)}` }));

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
  return { width, height, x0, x1, nowX: tx(now), nowLabel: new Date(now).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...(input.timeZone ? { timeZone: input.timeZone } : {}) }), days: dayList, bands, hidden: input.environments.length - shown.length, headline, sub, refusals, refusedTotal, outTotal };
}
