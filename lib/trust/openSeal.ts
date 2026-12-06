/**
 * Open seal: V19's own security controls drawn as a ring of stones, one per control, with the gaps left
 * visible. Pure layout over lib/trust/controlLibrary.ts, no I/O.
 *
 * A filled stone is in place, a half stone is partly in place, an empty dotted stone is not there yet.
 * Stones keep the library's order inside each category, so the ring matches /trust/controls.csv row for
 * row. Every status is V19's own assessment; the picture says so and never implies an audit.
 *
 * Drawn by openSealRender.ts. The Trust page belongs to the website; this file and the renderer are the
 * hand-over.
 */
import { CONTROL_CATEGORIES, TRUST_CONTROLS, controlCounts, controlStatusLabel, type ControlCategory, type ControlStatus, type TrustControl } from "./controlLibrary";

export interface OsStone { id: string; title: string; status: ControlStatus; statusLabel: string; category: ControlCategory; evidence: string; detail: string; path: string; halfPath: string | null; midAngle: number }
export interface OsGroup { id: ControlCategory; label: string; inPlace: number; total: number; labelX: number; labelY: number; anchor: "start" | "middle" | "end"; arc: string }
export interface OsGap { id: string; title: string; detail: string; evidence: string }
export interface OsScene {
  size: number; cx: number; cy: number; outer: number; inner: number;
  /** Under 360px: no category names inside the ring, shorter line under the count. */
  compact: boolean;
  stones: OsStone[]; groups: OsGroup[];
  counts: { in_place: number; partial: number; not_yet: number; total: number };
  headline: string; sub: string;
  /** Not-yet controls first, then partly in place, in library order. */
  gaps: OsGap[];
  /** True only when every stone is filled. */
  closed: boolean;
}

export interface OsInput { controls?: ReadonlyArray<TrustControl>; size?: number }

const GROUP_GAP = 0.06;
const STONE_PAD = 0.012;

function segment(cx: number, cy: number, ri: number, ro: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  return `M${p(ro, a0)} A${ro} ${ro} 0 0 1 ${p(ro, a1)} L${p(ri, a1)} A${ri} ${ri} 0 0 0 ${p(ri, a0)} Z`;
}

export function buildOpenSeal(input: OsInput = {}): OsScene {
  const controls = input.controls ?? TRUST_CONTROLS;
  const size = input.size ?? 520;
  const cx = size / 2, cy = size / 2;
  const compact = size < 360;
  const outer = size / 2 - 8, inner = outer - Math.round(size * 0.115);
  const used = CONTROL_CATEGORIES.filter((c) => controls.some((control) => control.category === c.id));
  const unit = controls.length ? (2 * Math.PI - GROUP_GAP * used.length) / controls.length : 0;

  const stones: OsStone[] = [];
  const groups: OsGroup[] = [];
  // Starts at nine o'clock so no two short groups share the crowded top of the ring.
  let angle = Math.PI + GROUP_GAP / 2;
  for (const category of used) {
    const mine = controls.filter((c) => c.category === category.id);
    const start = angle;
    for (const control of mine) {
      const a0 = angle + STONE_PAD, a1 = angle + unit - STONE_PAD;
      stones.push({
        id: control.id, title: control.title, status: control.status, statusLabel: controlStatusLabel(control.status), category: control.category,
        evidence: control.evidence, detail: control.detail, midAngle: (a0 + a1) / 2,
        path: segment(cx, cy, inner, outer, a0, a1),
        halfPath: control.status === "partial" ? segment(cx, cy, inner, (inner + outer) / 2, a0, a1) : null,
      });
      angle += unit;
    }
    const mid = (start + angle) / 2, r = inner - 28;
    const cos = Math.cos(mid);
    // A label level with the centre would run into the headline, so it steps below or above it.
    const rawY = cy + (r - 14) * Math.sin(mid);
    const labelY = Math.abs(rawY - cy) < 40 ? cy + (rawY >= cy ? 44 : -52) : rawY;
    groups.push({
      id: category.id, label: category.label, total: mine.length, inPlace: mine.filter((c) => c.status === "in_place").length,
      labelX: cx + (r - 14) * cos, labelY, anchor: Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "end" : "start",
      arc: `M${(cx + (inner - 10) * Math.cos(start + STONE_PAD)).toFixed(2)} ${(cy + (inner - 10) * Math.sin(start + STONE_PAD)).toFixed(2)} A${inner - 10} ${inner - 10} 0 ${angle - start > Math.PI ? 1 : 0} 1 ${(cx + (inner - 10) * Math.cos(angle - STONE_PAD)).toFixed(2)} ${(cy + (inner - 10) * Math.sin(angle - STONE_PAD)).toFixed(2)}`,
    });
    angle += GROUP_GAP;
  }

  const counts = controlCounts(controls);
  const gap = (c: TrustControl): OsGap => ({ id: c.id, title: c.title, detail: c.detail, evidence: c.evidence });
  return {
    size, cx, cy, outer, inner, compact, stones, groups, counts,
    headline: `${counts.in_place} of ${counts.total}`,
    sub: compact ? "in place" : `in place · ${counts.partial} partly · ${counts.not_yet} not yet`,
    gaps: [...controls.filter((c) => c.status === "not_yet").map(gap), ...controls.filter((c) => c.status === "partial").map(gap)],
    closed: counts.total > 0 && counts.in_place === counts.total,
  };
}
