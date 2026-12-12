/**
 * Gravity: what is waiting on a person, drawn as distance from them. Pure layout, no I/O.
 *
 * The person is the centre. Each waiting thing arrives at the edge and falls inward the longer it
 * waits, on a log scale from two minutes (edge) to a day (beside the centre), so whatever sits nearest
 * has waited longest. The disc is cut into up to four parts, one per kind of thing. A part whose list
 * could not be read is marked unread and never drawn as empty.
 *
 * Drawn by gravityRender.ts; shared by the desktop app (your own inbox) and the cockpit (the
 * workspace's review queues). Each dot opens a close-up (gvCloseUp): the exact second it started
 * waiting, any moments recorded with it, and how long it has waited so far.
 */
import { buildCloseUp, closeUpMoment, closeUpSpan, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

export type GvTone = "wait" | "bad" | "run";

export interface GvSector {
  id: string;
  /** Plain name of this kind of thing, e.g. "Approvals". */
  label: string;
  tone: GvTone;
  /** What opening one of these does, in the viewer's words ("Decide this approval"). The close-up's button. */
  action?: string;
}

export interface GvItem {
  id: string;
  sector: string;
  title: string;
  /** One short line of context: who asked, where it is held. */
  detail?: string;
  /** When it started waiting. Unknown stays on the edge and sorts last. */
  since?: string | null;
  /** Who or what put it there, when that is recorded ("Dana Park", "the deploy agent"). */
  by?: string;
  /** When it stops waiting by itself (a request that expires), when one is set. */
  expiresAt?: string | null;
  /** Other recorded facts about it, shown beside its close-up. */
  facts?: readonly CloseUpFact[];
  /** What opening this one does, when it differs from its kind's ("Open the failed run"). */
  action?: string;
}

/** What one waiting thing opens. Turned into a close-up by gvCloseUp. */
export interface GvDetail { title: string; kicker: string; tone: CloseUpTone; since: string | null; steps: CloseUpStepInput[]; facts: CloseUpFact[]; rank: number; action: string }

/** The button on a close-up when its kind names no action of its own. */
export const GV_OPEN = "Open it";

export interface GvInput {
  sectors: readonly GvSector[];
  items: readonly GvItem[];
  /** Sector ids whose list could not be read. */
  unread?: readonly string[];
  now: Date;
  size?: number;
}

export interface GvRing { r: number; label: string }
export interface GvSectorScene {
  id: string; label: string; tone: GvTone;
  /** null when this part could not be read. */
  count: number | null;
  a0: number; a1: number;
  labelX: number; labelY: number; anchor: "start" | "end"; below: boolean;
}
export interface GvDot { id: string; sector: string; tone: GvTone; x: number; y: number; edgeX: number; edgeY: number; rank: number; first: boolean }
export interface GvRow { id: string; sector: string; tone: GvTone; rank: number; title: string; detail: string; age: string; kind: string }
export interface GvScene {
  size: number; cx: number; cy: number; radius: number; core: number;
  rings: GvRing[]; sectors: GvSectorScene[]; dots: GvDot[]; rows: GvRow[];
  total: number;
  /** Longest wait in words, or null when nothing has a known start. */
  longest: string | null;
  headline: string;
  unreadNote: string | null;
  details: Record<string, GvDetail>;
}

export const GV_EDGE_MINUTES = 2;
export const GV_CORE_MINUTES = 24 * 60;
/** Most dots drawn in one part; the count beside the part still says how many there are. */
export const GV_MAX_DOTS_PER_SECTOR = 14;

/** 0 at the edge (just arrived) to 1 beside the centre (a day or more). */
export function gravityDepth(minutes: number | null): number {
  if (minutes === null || !Number.isFinite(minutes)) return 0;
  if (minutes <= GV_EDGE_MINUTES) return 0;
  return Math.min(1, Math.log(minutes / GV_EDGE_MINUTES) / Math.log(GV_CORE_MINUTES / GV_EDGE_MINUTES));
}

export function waitedMinutes(since: string | null | undefined, now: Date): number | null {
  if (!since) return null;
  const at = Date.parse(since);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, (now.getTime() - at) / 60_000);
}

/** "4 m", "1 h 55 m", "19 h", "3 d". */
export function waitedLabel(minutes: number | null): string {
  if (minutes === null) return "Time unknown";
  const m = Math.floor(minutes);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} m`;
  const h = Math.floor(m / 60);
  if (h < 10) return m % 60 ? `${h} h ${m % 60} m` : `${h} h`;
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

// Parts sit in the four corners, clockwise from the upper left, so their names fit in the square's corners.
const CORNERS = [-0.75 * Math.PI, -0.25 * Math.PI, 0.25 * Math.PI, 0.75 * Math.PI];

export function buildGravity(input: GvInput): GvScene {
  const size = input.size ?? 420;
  const cx = size / 2, cy = size / 2;
  const radius = size / 2 - 34;
  const core = Math.max(26, size * 0.085);
  const sectors = input.sectors.slice(0, 4);
  const unread = new Set(input.unread ?? []);
  const known = new Set(sectors.map((s) => s.id));
  const rOf = (minutes: number | null) => radius - (radius - core - 12) * gravityDepth(minutes);

  const aged = input.items
    .filter((item) => known.has(item.sector) && !unread.has(item.sector))
    .map((item) => ({ item, minutes: waitedMinutes(item.since, input.now) }))
    .sort((a, b) => (b.minutes ?? -1) - (a.minutes ?? -1) || a.item.id.localeCompare(b.item.id));
  const rank = new Map(aged.map((entry, index) => [entry.item.id, index + 1]));

  const span = (2 * Math.PI) / Math.max(1, sectors.length);
  const sectorScenes: GvSectorScene[] = [];
  const dots: GvDot[] = [];
  sectors.forEach((sector, index) => {
    const mid = sectors.length === 4 ? CORNERS[index] : -Math.PI / 2 + span * index + span / 2 - (sectors.length === 1 ? span / 2 : 0);
    const a0 = mid - span / 2, a1 = mid + span / 2;
    const mine = aged.filter((entry) => entry.item.sector === sector.id);
    const left = Math.cos(mid) < 0, below = Math.sin(mid) > 0;
    sectorScenes.push({
      id: sector.id, label: sector.label, tone: sector.tone, count: unread.has(sector.id) ? null : mine.length, a0, a1,
      labelX: left ? 4 : size - 4, labelY: below ? size - 22 : 14, anchor: left ? "start" : "end", below,
    });
    const shown = mine.slice(0, GV_MAX_DOTS_PER_SECTOR);
    const pad = Math.min(0.22, span * 0.14);
    shown.forEach((entry, i) => {
      // Spread across the part; alternate around the middle so the oldest sit apart from each other.
      const order = i % 2 === 0 ? i / 2 : shown.length - 1 - (i - 1) / 2;
      const angle = a0 + pad + ((a1 - a0 - 2 * pad) * (order + 0.5)) / shown.length;
      const r = rOf(entry.minutes);
      const place = rank.get(entry.item.id) ?? 0;
      dots.push({
        id: entry.item.id, sector: sector.id, tone: sector.tone, rank: place, first: place === 1 && entry.minutes !== null,
        x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle), edgeX: cx + radius * Math.cos(angle), edgeY: cy + radius * Math.sin(angle),
      });
    });
  });

  const labels = new Map(sectors.map((s) => [s.id, s]));
  const rows: GvRow[] = aged.map((entry, index) => {
    const sector = labels.get(entry.item.sector)!;
    return { id: entry.item.id, sector: sector.id, tone: sector.tone, rank: index + 1, title: entry.item.title, detail: entry.item.detail ?? "", age: waitedLabel(entry.minutes), kind: sector.label };
  });

  const details: Record<string, GvDetail> = {};
  aged.forEach((entry, index) => {
    const { item } = entry;
    const sector = labels.get(item.sector)!;
    const steps: CloseUpStepInput[] = [{ at: item.since ?? null, label: "Started waiting", by: item.by, note: item.detail && !(item.by && item.detail.toLowerCase().includes(item.by.toLowerCase())) ? item.detail : undefined, tone: sector.tone === "bad" ? "bad" : "wait" }];
    if (item.expiresAt) steps.push({ at: item.expiresAt, label: "Expires if nobody decides", by: "V19, by itself", planned: true });
    details[item.id] = {
      title: item.title, kicker: sector.label, tone: sector.tone === "bad" ? "bad" : "wait", since: item.since ?? null, steps, rank: index + 1, action: item.action ?? sector.action ?? GV_OPEN,
      facts: [{ label: "Kind", value: sector.label }, ...(item.facts ?? [])],
    };
  });

  const total = rows.length;
  const longestMinutes = aged.find((entry) => entry.minutes !== null)?.minutes ?? null;
  const unreadLabels = sectors.filter((s) => unread.has(s.id)).map((s) => s.label.toLowerCase());
  const rings: GvRing[] = [
    { r: rOf(GV_EDGE_MINUTES), label: "now" },
    { r: rOf(60), label: "1 h" },
    { r: rOf(360), label: "6 h" },
  ];
  return {
    size, cx, cy, radius, core, rings, sectors: sectorScenes, dots, rows, total,
    longest: longestMinutes === null ? null : waitedLabel(longestMinutes),
    headline: total === 0 ? "Nothing is waiting" : total === 1 ? "1 thing is stopped until someone acts" : `${total} things are stopped until someone acts`,
    unreadNote: unreadLabels.length ? `Couldn't read ${unreadLabels.join(", ")}. That part is not empty; it is unknown.` : null,
    details,
  };
}

/** The close-up for one waiting thing: when it started, what is set to happen, and the wait so far to the second. */
export function gvCloseUp(scene: GvScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  if (!d) return null;
  const started = d.since ? Date.parse(d.since) : NaN;
  const total = Object.keys(scene.details).length;
  const steps: CloseUpStepInput[] = [...d.steps];
  // "Still waiting" is where things stand; it carries no time of its own because nothing was recorded at this second.
  if (!steps.some((s) => s.planned)) steps.push({ label: "Someone acts on it", planned: true });
  return buildCloseUp({
    id, title: d.title, kicker: d.kicker, tone: d.tone, steps, now, timeZone,
    facts: [
      { label: "Waiting since", value: closeUpMoment(d.since, timeZone) },
      Number.isFinite(started) && { label: "Waited so far", value: closeUpSpan(now.getTime() - started) },
      { label: "Place in line", value: `${d.rank} of ${total}, longest wait first` },
      ...d.facts,
    ],
  });
}

/** A pie wedge from the core to the edge, for marking an unread part. */
export function gravityWedge(scene: GvScene, a0: number, a1: number): string {
  const { cx, cy, radius, core } = scene;
  const p = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(core + 8, a0)} L${p(radius, a0)} A${radius} ${radius} 0 ${large} 1 ${p(radius, a1)} L${p(core + 8, a1)} A${core + 8} ${core + 8} 0 ${large} 0 ${p(core + 8, a0)} Z`;
}
