/**
 * Recovery: every deployment incident drawn from the moment it was reported, all starting at the same
 * line, on a time scale that gives the first minutes as much room as the later days. The thick red part
 * is the time it hurt (reported until mitigated), the thin part is the time until it was closed, and each
 * small ring is an update someone wrote. One look answers "how fast do we recover, and which incident is
 * still hurting". Pure layout: no I/O and no clock of its own. Drawn by recoveryRender.ts, shared by the
 * cockpit and the desktop app; RecoveryData is declared here so the desktop imports no server code.
 */
import { buildCloseUp, closeUpSpan, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

export interface RcUpdate { at: string; by?: string; body: string }

/** One incident as the picture reads it (lib/releaseops/recoveryRead.ts). Times are ISO strings. */
export interface RcIncident {
  id: string; title: string;
  /** low | medium | high | critical */
  severity: string;
  /** open | mitigated | resolved | wont_fix */
  status: string;
  releaseId: string; releaseTag?: string | null;
  reportedAt: string; reportedBy?: string;
  mitigatedAt?: string | null; mitigatedBy?: string;
  resolvedAt?: string | null; resolvedBy?: string;
  owner?: string; ownerSetAt?: string | null;
  summary?: string | null; externalUrl?: string | null;
  updates?: readonly RcUpdate[];
}

export interface RecoveryData { incidents: RcIncident[]; days: number; readAt: string }

export type RcState = "hurting" | "mitigated" | "closed";

export interface RcRow {
  id: string; title: string; meta: string; state: RcState; critical: boolean; y: number;
  /** Where the red part ends, and where the whole line ends (the same point while it still hurts). */
  xHurt: number; xEnd: number;
  /** True when the line is still growing: the incident is not closed. */
  live: boolean;
  /** Where each written update sits on the line. */
  updates: number[];
  note: string; tone: "bad" | "wait" | "ok" | "none"; label: string;
}

export interface RcTick { x: number; label: string }
export interface RcDetail { title: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: (CloseUpFact | false | null | undefined)[] }

export interface RcScene {
  width: number; height: number; railX0: number; railX1: number;
  ticks: RcTick[]; rows: RcRow[]; hidden: number;
  open: number; mitigated: number; days: number;
  /** The typical time to mitigate among the incidents drawn; null with fewer than three. */
  typical: { x: number; label: string } | null;
  headline: string; sub: string;
  details: Record<string, RcDetail>;
}

export const RC_MAX_ROWS = 8;
const ROW_H = 44;
const TOP = 44;
const LABEL_W = 250;
const NOTE_W = 176;
const MIN = 60_000;
const SCALE: ReadonlyArray<[number, string]> = [[MIN, "1 min"], [10 * MIN, "10 min"], [60 * MIN, "1 hour"], [6 * 60 * MIN, "6 hours"], [24 * 60 * MIN, "1 day"], [7 * 24 * 60 * MIN, "7 days"], [30 * 24 * 60 * MIN, "30 days"], [90 * 24 * 60 * MIN, "90 days"]];

const at = (v: string | null | undefined): number | null => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const SEVERITY: Record<string, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

interface Span { i: RcIncident; start: number; hurtEnd: number; end: number; state: RcState; neverMitigated: boolean }

function toSpan(i: RcIncident, now: number): Span | null {
  const start = at(i.reportedAt); if (start === null) return null;
  const mitigated = at(i.mitigatedAt); const resolved = at(i.resolvedAt);
  const closed = i.status === "resolved" || i.status === "wont_fix";
  if (closed) {
    const end = Math.max(start, resolved ?? mitigated ?? start);
    const hurtEnd = mitigated !== null ? Math.min(Math.max(start, mitigated), end) : end;
    return { i, start, hurtEnd, end, state: "closed", neverMitigated: mitigated === null };
  }
  if (i.status === "mitigated" && mitigated !== null) return { i, start, hurtEnd: Math.max(start, mitigated), end: Math.max(now, mitigated), state: "mitigated", neverMitigated: false };
  return { i, start, hurtEnd: Math.max(start, now), end: Math.max(start, now), state: "hurting", neverMitigated: false };
}

export interface RcInput { data: Pick<RecoveryData, "incidents" | "days">; now: Date; width: number }

export function buildRecovery(input: RcInput): RcScene {
  const now = input.now.getTime();
  const width = Math.max(600, Math.round(input.width));
  const days = input.data.days;
  const from = now - days * 24 * 60 * MIN;
  const spans = input.data.incidents.map((i) => toSpan(i, now)).filter((s): s is Span => s !== null)
    .filter((s) => s.state !== "closed" || s.start >= from)
    // What still hurts comes first, then what is mitigated but not closed, then the newest closed ones.
    .sort((a, b) => order(a.state) - order(b.state) || b.start - a.start || a.i.id.localeCompare(b.i.id));
  const shown = spans.slice(0, RC_MAX_ROWS);
  const longest = Math.max(60 * MIN, ...shown.map((s) => s.end - s.start));
  const maxMs = (SCALE.find(([ms]) => ms >= longest) ?? SCALE[SCALE.length - 1]!)[0];
  const railX0 = LABEL_W; const railX1 = width - NOTE_W;
  // The first minute takes the first stretch at even pace; after it the scale is logarithmic.
  const lead = 28;
  const tx = (ms: number) => {
    if (ms <= MIN) return railX0 + (Math.max(0, ms) / MIN) * lead;
    return railX0 + lead + (Math.log(Math.min(ms, maxMs) / MIN) / Math.log(maxMs / MIN)) * (railX1 - railX0 - lead);
  };
  const ticks: RcTick[] = SCALE.filter(([ms]) => ms <= maxMs).map(([ms, label]) => ({ x: tx(ms), label }));

  const details: Record<string, RcDetail> = {};
  const rows: RcRow[] = shown.map((s, idx) => {
    const { i } = s;
    const hurtMs = s.hurtEnd - s.start; const totalMs = s.end - s.start;
    const severity = SEVERITY[i.severity] ?? cap(i.severity);
    const meta = [severity, i.releaseTag || null, i.owner ? `owner ${i.owner}` : s.state === "closed" ? null : "no owner"].filter(Boolean).join(" · ");
    const note = s.state === "hurting" ? `Open for ${closeUpSpan(hurtMs)}`
      : s.state === "mitigated" ? `Mitigated in ${closeUpSpan(hurtMs)}`
        : s.neverMitigated ? `${i.status === "wont_fix" ? "Closed" : "Resolved"} in ${closeUpSpan(totalMs)}` : `Mitigated in ${closeUpSpan(hurtMs)}`;
    const tone = s.state === "hurting" ? "bad" : s.state === "mitigated" ? "wait" : "none";
    const updates = (i.updates ?? []).flatMap((u) => { const t = at(u.at); return t !== null && t >= s.start && t <= s.end ? [tx(t - s.start)] : []; });
    details[i.id] = detailOf(s, now);
    return {
      id: i.id, title: i.title, meta, state: s.state, critical: i.severity === "critical", y: TOP + idx * ROW_H + ROW_H / 2,
      xHurt: tx(hurtMs), xEnd: tx(totalMs), live: s.state !== "closed", updates, note, tone,
      label: `${i.title}, ${severity.toLowerCase()} severity: ${note.charAt(0).toLowerCase()}${note.slice(1)}${s.state === "closed" && !s.neverMitigated ? `, closed after ${closeUpSpan(totalMs)}` : ""}`,
    };
  });

  const open = spans.filter((s) => s.state === "hurting").length;
  const mitigated = spans.filter((s) => s.state === "mitigated").length;
  const times = shown.filter((s) => s.state !== "hurting" && !s.neverMitigated).map((s) => s.hurtEnd - s.start);
  const typicalMs = times.length >= 3 ? median(times) : null;
  const oldestOpen = Math.max(0, ...spans.filter((s) => s.state === "hurting").map((s) => now - s.start));
  const windowWord = `the last ${days} days`;
  const headline = open > 0 ? `${open} ${open === 1 ? "incident is" : "incidents are"} still hurting` : mitigated > 0 ? `Nothing is hurting; ${mitigated} mitigated ${mitigated === 1 ? "incident is" : "incidents are"} not closed yet` : "No incident is open";
  const sub = spans.length === 0 ? `No incidents were reported in ${windowWord}.`
    : open > 0 ? `${open === 1 ? "It has" : "The oldest has"} been open for ${closeUpSpan(oldestOpen)}.${typicalMs !== null ? ` Incidents here were typically mitigated in ${closeUpSpan(typicalMs)}.` : ""}`
      : typicalMs !== null ? `In ${windowWord}: ${spans.length} incidents, typically mitigated in ${closeUpSpan(typicalMs)}.`
        : `In ${windowWord}: ${spans.length} ${spans.length === 1 ? "incident" : "incidents"}.`;
  const height = TOP + Math.max(1, rows.length) * ROW_H + 12;
  return {
    width, height, railX0, railX1, ticks, rows, hidden: spans.length - shown.length, open, mitigated, days,
    typical: typicalMs !== null ? { x: tx(typicalMs), label: `typical ${closeUpSpan(typicalMs)}` } : null,
    headline, sub, details,
  };
}

function order(state: RcState): number { return state === "hurting" ? 0 : state === "mitigated" ? 1 : 2; }

function detailOf(s: Span, now: number): RcDetail {
  const { i } = s;
  const severity = SEVERITY[i.severity] ?? cap(i.severity);
  const steps: CloseUpStepInput[] = [{ at: i.reportedAt, label: "Reported", by: i.reportedBy, note: i.summary || undefined, tone: "bad" }];
  if (i.owner) steps.push({ at: i.ownerSetAt ?? null, label: `Owner set: ${i.owner}`, note: "The time is when the owner was last set or changed." });
  for (const u of i.updates ?? []) steps.push({ at: u.at, label: "Update written", by: u.by, note: u.body.length > 220 ? `${u.body.slice(0, 217)}...` : u.body });
  if (i.mitigatedAt) steps.push({ at: i.mitigatedAt, label: "Mitigated: it stopped hurting", by: i.mitigatedBy, tone: "ok" });
  if (s.state === "closed") steps.push({ at: i.resolvedAt ?? null, label: i.status === "wont_fix" ? "Closed as won't fix" : "Resolved", by: i.resolvedBy, tone: i.status === "wont_fix" ? "none" : "ok" });
  else if (s.state === "mitigated") steps.push({ label: "Someone resolves it", note: "Mitigated incidents stay open until someone closes them.", tone: "wait", planned: true });
  else steps.push({ label: "Someone mitigates it", note: i.owner ? undefined : "Nobody owns this incident yet.", tone: "bad", planned: true });
  const hurtMs = s.hurtEnd - s.start;
  return {
    title: i.title, tone: s.state === "hurting" ? "bad" : s.state === "mitigated" ? "wait" : "none", steps,
    facts: [
      { label: s.state === "hurting" ? "Hurting for" : s.neverMitigated ? "Never marked mitigated; open for" : "Time to mitigate", value: closeUpSpan(hurtMs) },
      s.state === "closed" && { label: i.status === "wont_fix" ? "Time to close" : "Time to resolve", value: closeUpSpan(s.end - s.start) },
      s.state === "mitigated" && { label: "Mitigated, not closed for", value: closeUpSpan(Math.max(0, now - s.hurtEnd)) },
      { label: "Severity", value: severity },
      { label: "Release", value: i.releaseTag || i.releaseId, mono: !i.releaseTag },
      { label: "Owner", value: i.owner ?? "Nobody" },
      { label: "Updates written", value: String((i.updates ?? []).length) },
      !!i.externalUrl && { label: "Linked", value: i.externalUrl as string },
      { label: "Record", value: i.id, mono: true },
    ],
  };
}

/** The close-up of one incident: reported, owned, every update, mitigated and closed, to the second. */
export function rcCloseUp(scene: RcScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  if (!d) return null;
  return buildCloseUp({ id, kicker: "One incident", title: d.title, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone });
}
