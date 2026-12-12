/**
 * Draws the Open water scene (lib/releaseops/openWater.ts). The cockpit and the desktop app each bundle
 * their own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks.
 */
import type { OwScene } from "./openWater";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

export interface OwRenderOptions {
  /** The mark or stretch whose close-up is open, and how to open another; without `onSelect` the picture is a still image. */
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** Books a slot in the open window whose close-up is open; given only when that stretch can still be booked. */
  onBook?: () => void;
  /** Opens the deploy calendar, where a booked slot is moved or cancelled. Adds the button to a booked slot's close-up. */
  onOpenBooked?: () => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OwH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;
const n = (v: number) => v.toFixed(1);

export function renderOpenWater(h: OwH, scene: OwScene, opts: OwRenderOptions = {}) {
  const pick = (id: string, label: string) => closeUpPick(id, opts.selectedId, opts.onSelect, `${label}. Open the close-up.`);
  const svg: unknown[] = [];
  const bottom = scene.height - 22;
  for (const [i, day] of scene.days.entries()) {
    svg.push(h("path", { key: `d${i}`, className: "ow-grid", d: `M${n(day.x)} 22V${n(bottom)}` }));
    svg.push(h("text", { key: `dl${i}`, className: "ow-day", "data-today": day.today ? "true" : undefined, x: n(day.x + day.w / 2), y: 14, textAnchor: "middle" }, day.label));
  }
  svg.push(h("path", { key: "dend", className: "ow-grid", d: `M${n(scene.x1)} 24V${n(bottom)}` }));
  for (const band of scene.bands) {
    const k = band.id;
    svg.push(h("text", { key: `n${k}`, className: "ow-name", x: 0, y: n(band.y + band.h / 2 - 3) }, band.name));
    svg.push(h("text", { key: `r${k}`, className: "ow-rule", "data-unreadable": band.unreadable ? "true" : undefined, x: 0, y: n(band.y + band.h / 2 + 13) }, band.rule));
    const clip = `ow-clip-${k}`;
    svg.push(h("clipPath", { key: `c${k}`, id: clip }, h("rect", { x: n(scene.x0), y: n(band.y), width: n(scene.x1 - scene.x0), height: band.h, rx: 6 })));
    const inner: unknown[] = [];
    for (const [i, seg] of band.segments.entries()) {
      if (seg.state === "closed") continue;
      inner.push(h("rect", { key: `s${i}`, className: "ow-seg", "data-state": seg.state, x: n(seg.x0), y: n(band.y), width: n(Math.max(1, seg.x1 - seg.x0)), height: band.h }, seg.reason ? h("title", null, `Frozen: ${seg.reason}`) : null));
      if (seg.state === "frozen") inner.push(h("path", { key: `f${i}`, className: "ow-frozen-edge", d: `M${n(seg.x0)} ${n(band.y)}V${n(band.y + band.h)}M${n(seg.x1)} ${n(band.y)}V${n(band.y + band.h)}` }));
    }
    // Everything before now is history: slightly quieter than what is still ahead.
    inner.push(h("rect", { key: "past", className: "ow-past", x: n(scene.x0), y: n(band.y), width: n(Math.max(0, scene.nowX - scene.x0)), height: band.h }));
    svg.push(h("g", { key: `g${k}`, clipPath: `url(#${clip})` }, ...inner));
    svg.push(h("rect", { key: `b${k}`, className: "ow-band", "data-unreadable": band.unreadable ? "true" : undefined, x: n(scene.x0), y: n(band.y), width: n(scene.x1 - scene.x0), height: band.h, rx: 6 }));
    // Each stretch is a mark of its own: it opens everything that happened inside it.
    if (opts.onSelect) for (const seg of band.segments) {
      const word = seg.state === "open" ? "open window" : seg.state === "frozen" ? "freeze" : "closed stretch";
      svg.push(h("g", { key: `p${seg.id}`, clipPath: `url(#${clip})`, ...pick(seg.id, `${band.name}, ${word}`) }, h("rect", { className: "cu-hit", x: n(seg.x0), y: n(band.y), width: n(Math.max(1, seg.x1 - seg.x0)), height: band.h })));
    }
    for (const [i, seg] of band.segments.entries()) {
      if (seg.state === "frozen" && seg.reason && seg.x1 - seg.x0 > 8) {
        // The label steps aside when the now line runs through its freeze, so the line never crosses the words.
        const mid = (seg.x0 + seg.x1) / 2;
        const crossed = Math.abs(scene.nowX - mid) < 110;
        const right = scene.nowX < scene.x1 - 220;
        svg.push(h("text", { key: `fl${k}${i}`, className: "ow-frozen-label", x: n(crossed ? scene.nowX + (right ? 8 : -8) : Math.min(Math.max(mid, scene.x0 + 40), scene.x1 - 40)), y: n(band.y - 6), textAnchor: crossed ? (right ? "start" : "end") : "middle" }, `Frozen · ${seg.reason.length > 28 ? `${seg.reason.slice(0, 27)}…` : seg.reason}`));
      }
    }
    for (const [i, mark] of band.marks.entries()) {
      const title = h("title", { key: "t" }, mark.title);
      // A wider invisible target under each small mark, so a single dot is easy to hit.
      const hit = h("circle", { key: "h", className: "ow-hit", cx: n(mark.x), cy: n(mark.y), r: 9 });
      const shape = mark.kind === "out" ? h("circle", { key: "s", className: "ow-out", cx: n(mark.x), cy: n(mark.y), r: 3.5 })
        : mark.kind === "refused" ? h("path", { key: "s", className: "ow-refused", d: `M${n(mark.x)} ${n(mark.y - 6)}V${n(mark.y + 6)}` })
        : mark.x2 !== undefined ? h("rect", { key: "s", className: "ow-booked", x: n(mark.x), y: n(mark.y - 5), width: n(Math.max(10, mark.x2 - mark.x)), height: 10, rx: 5 })
        : h("rect", { key: "s", className: "ow-booked", x: n(mark.x - 8), y: n(mark.y - 5), width: 16, height: 10, rx: 5 });
      svg.push(h("g", { key: `m${k}${i}`, className: "ow-mark", ...pick(mark.id, mark.title) }, title, hit, shape));
    }
  }
  svg.push(h("path", { key: "now", className: "ow-now", d: `M${n(scene.nowX)} 22V${n(bottom)}` }));
  svg.push(h("rect", { key: "nowp", className: "ow-now-pill", x: n(scene.nowX - 21), y: n(bottom), width: 42, height: 20, rx: 10 }));
  svg.push(h("text", { key: "nowl", className: "ow-now-label", x: n(scene.nowX), y: n(bottom + 14), textAnchor: "middle" }, scene.nowLabel));

  const key = (cls: string, label: string) => h("span", { key: label, className: "ow-key" }, h("i", { className: cls }), label);
  return h("section", { className: "ow", "aria-label": "When changes can go out" },
    h("div", { className: "ow-head" },
      h("div", { className: "ow-titles" },
        h("span", { className: "ow-eyebrow" }, "Open water"),
        h("p", { className: "ow-headline" }, scene.headline),
        h("p", { className: "ow-sub" }, scene.sub)),
      h("div", { className: "ow-keys" }, key("ow-key-open", "open"), key("ow-key-closed", "closed"), key("ow-key-frozen", "frozen"), key("ow-key-out", "went out"), key("ow-key-refused", "refused"), scene.bands.some((b) => b.marks.some((m) => m.kind === "booked")) ? key("ow-key-booked", "booked") : null)),
    h("div", { className: "ow-scroll" },
      h("svg", { className: "ow-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg)),
    opts.onSelect && scene.bands.length > 0 && !opts.closeUp ? h("p", { className: "cu-hint" }, "Click a dot, a tick or a stretch to see it to the second.") : null,
    opts.closeUp ? renderCloseUp(h, opts.closeUp, { onClose: () => opts.onSelect?.(null), action: opts.onBook ? { label: "Book a slot here", onClick: opts.onBook } : opts.onOpenBooked && opts.closeUp.id.startsWith("book:") ? { label: "See it on the deploy calendar", onClick: opts.onOpenBooked } : null }) : null,
    h("ul", { className: "ow-now-list" }, ...scene.bands.map((band) => h("li", { key: band.id }, h("i", { className: "ow-dot", "data-state": band.nowState }), h("b", null, band.name), h("span", null, band.now)))),
    scene.refusals.length > 0 ? h("p", { className: "ow-more" }, `Turned away: ${scene.refusals.map((r) => `${r.label.toLowerCase()} ${r.count}`).join(" · ")}`) : null,
    scene.hidden > 0 ? h("p", { className: "ow-more" }, `${scene.hidden} more ${scene.hidden === 1 ? "environment is" : "environments are"} not drawn.`) : null);
}
