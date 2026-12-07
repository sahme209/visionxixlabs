/**
 * Draws the Runway scene (lib/ci/runway.ts). Takes the caller's `createElement` as `h` and uses no hooks,
 * like the other pictures; the wrapper owns the clock, the width, the window and which run is open.
 */
import { RW_HOURS, type RwScene } from "./runway";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

export interface RwRenderOptions {
  /** The run whose close-up is open, and how to open another; without `onSelect` the picture is a still image. */
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** Lets the viewer change how far back the picture reaches. */
  onHours?: (hours: number) => void;
  /** Queues a failed, timed-out or stopped run again from its close-up; given only to people who may. */
  onRerun?: (id: string) => void;
  /** Opens the full run (steps and log) from its close-up. */
  onOpen?: (id: string) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RwH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

const n = (v: number) => v.toFixed(1);
const BAR_H = 14;

export function renderRunway(h: RwH, scene: RwScene, opts: RwRenderOptions = {}) {
  const { railX0, railX1, nowX } = scene;
  const bottom = scene.height - 8;
  const svg: unknown[] = [];
  for (const [i, tick] of scene.ticks.entries()) {
    svg.push(h("path", { key: `g${i}`, className: "rw-grid", d: `M${n(tick.x)} 30V${n(bottom)}` }));
    svg.push(h("text", { key: `gl${i}`, className: "rw-tick", x: n(tick.x), y: 20, textAnchor: "middle" }, tick.label));
  }
  // The holding band: a quiet strip where runs wait before a runner takes them.
  svg.push(h("rect", { key: "hold", className: "rw-hold", x: n(railX0), y: n(scene.holdY0), width: n(railX1 - railX0), height: n(scene.holdY1 - scene.holdY0), rx: 6 }));
  svg.push(h("text", { key: "holdw", className: "rw-who", x: 0, y: n(scene.holdY0 + 14) }, "Waiting for a runner"));
  svg.push(h("text", { key: "holdr", className: "rw-role", x: 0, y: n(scene.holdY0 + 30) }, "dotted = time spent waiting"));
  svg.push(h("text", { key: "holdn", className: "rw-note", "data-tone": scene.waiting > 0 ? "wait" : undefined, x: n(railX1 + 10), y: n(scene.holdY0 + 14) }, scene.waiting === 0 ? "Nothing waiting" : `${scene.waiting} waiting now`));

  for (const lane of scene.lanes) {
    svg.push(h("text", { key: `w${lane.id}`, className: "rw-who", "data-off": lane.off ? "true" : undefined, x: 0, y: n(lane.y - 2) }, lane.name));
    svg.push(h("text", { key: `r${lane.id}`, className: "rw-role", x: 0, y: n(lane.y + 14) }, lane.off ? "Runner, not taking tests" : "Runner"));
    svg.push(h("path", { key: `l${lane.id}`, className: "rw-lane", d: `M${n(railX0)} ${n(lane.y)}H${n(railX1)}` }));
    svg.push(h("text", { key: `n${lane.id}`, className: "rw-note", x: n(railX1 + 10), y: n(lane.y + 4) }, lane.note));
  }
  if (scene.lanes.length === 0) svg.push(h("text", { key: "nolane", className: "rw-note", x: n(railX0), y: n(scene.holdY1 + 28) }, "No runner is switched on for tests."));

  for (const mark of scene.marks) {
    const parts: unknown[] = [h("title", { key: "t" }, mark.label)];
    const y = mark.waitY;
    const w0 = mark.clippedStart ? mark.waitX0 : mark.waitX0 + 4;
    parts.push(h("rect", { key: "hw", className: "cu-hit", x: n(mark.waitX0 - 6), y: n(y - 7), width: n(Math.max(12, mark.waitX1 - mark.waitX0 + 12)), height: 14, rx: 6 }));
    if (!mark.clippedStart) parts.push(h("circle", { key: "s", className: "rw-asked", "data-tone": mark.tone, cx: n(mark.waitX0), cy: n(y), r: 2.5 }));
    if (mark.waitX1 - w0 > 1) parts.push(h("path", { key: "w", className: "rw-wait", "data-tone": mark.waitEnd === "waiting" ? "wait" : undefined, d: `M${n(w0)} ${n(y)}H${n(mark.waitX1)}` }));
    if (mark.waitEnd === "waiting") parts.push(h("circle", { key: "tip", className: "rw-tip", cx: n(mark.waitX1), cy: n(y), r: 3.5 }));
    if (mark.waitEnd === "dropped") parts.push(h("path", { key: "x", className: "rw-drop", d: `M${n(mark.waitX1 + 3)} ${n(y - 4)}V${n(y + 4)}` }));
    if (mark.run) {
      const r = mark.run;
      parts.push(h("path", { key: "c", className: "rw-fall", d: `M${n(r.x0)} ${n(y + 3)}V${n(r.y - BAR_H / 2)}` }));
      parts.push(h("rect", { key: "hr", className: "cu-hit", x: n(r.x0 - 4), y: n(r.y - 13), width: n(Math.max(12, r.x1 - r.x0 + 8)), height: 26, rx: 6 }));
      parts.push(h("rect", { key: "b", className: "rw-run", "data-tone": mark.tone, "data-live": r.live ? "true" : undefined, x: n(r.x0), y: n(r.y - BAR_H / 2), width: n(r.x1 - r.x0), height: BAR_H, rx: 3 }));
    }
    svg.push(h("g", { key: `m${mark.id}`, className: "rw-mark", ...closeUpPick(mark.id, opts.selectedId, opts.onSelect, `${mark.label}. Open the close-up.`) }, ...parts));
  }

  svg.push(h("path", { key: "now", className: "rw-now", d: `M${n(nowX)} 26V${n(bottom)}` }));
  svg.push(h("rect", { key: "nowp", className: "rw-now-pill", x: n(nowX - 21), y: 6, width: 42, height: 20, rx: 10 }));
  svg.push(h("text", { key: "nowl", className: "rw-now-label", x: n(nowX), y: 20, textAnchor: "middle" }, scene.nowLabel));

  const key = (cls: string, label: string) => h("span", { key: label, className: "rw-key" }, h("i", { className: cls }), label);
  const picked = opts.closeUp;
  return h("section", { className: "rw", "aria-label": "Runway" },
    h("div", { className: "rw-head" },
      h("div", { className: "rw-titles" },
        h("span", { className: "rw-eyebrow" }, "Runway"),
        h("p", { className: "rw-headline" }, scene.headline),
        h("p", { className: "rw-sub" }, scene.sub)),
      h("div", { className: "rw-side" },
        opts.onHours ? h("div", { className: "rw-hours", role: "group", "aria-label": "How far back" }, ...RW_HOURS.map((hours) =>
          h("button", { key: hours, type: "button", className: "rw-hour", "aria-pressed": scene.hours === hours, onClick: () => opts.onHours?.(hours) }, hours === 1 ? "1 hour" : `${hours} hours`))) : null,
        h("div", { className: "rw-keys" }, key("rw-key-wait", "waiting"), key("rw-key-ok", "passed"), key("rw-key-bad", "failed"), key("rw-key-run", "running"), key("rw-key-none", "stopped")))),
    h("div", { className: "rw-scroll" },
      h("svg", { className: "rw-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg)),
    opts.onSelect && scene.marks.length > 0 && !picked ? h("p", { className: "cu-hint" }, "Click a run to see it to the second.") : null,
    picked ? renderCloseUp(h, picked, { onClose: () => opts.onSelect?.(null), action: opts.onRerun && scene.details[picked.id]?.rerun ? { label: "Run tests again", onClick: () => opts.onRerun?.(picked.id) } : opts.onOpen ? { label: "Open the run", onClick: () => opts.onOpen?.(picked.id) } : null }) : null);
}
