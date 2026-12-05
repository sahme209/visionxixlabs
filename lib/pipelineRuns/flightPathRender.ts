/**
 * Draws the flight path and the layers scene as SVG.
 *
 * The cockpit (Next.js) and the desktop app (Vite) each have their own copy of React,
 * so this file does not import React: the caller passes its own createElement as `h`.
 * One drawing, two apps, no hooks here. Styles live in flightPath.css next to this file.
 */
import type { FlightLane, FlightScene, SlotState } from "./flightPath";
import { flightDuration } from "./flightPath";
import type { LayersScene } from "./layersScene";

export type H = (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => unknown;
export interface FlightRenderOptions {
  /** Unique per instance; SVG filter and gradient ids are built from it. */
  uid: string;
  selected: string | null;
  hover: string | null;
  onSelect: (nodeId: string) => void;
  onHover: (nodeId: string | null) => void;
}

const STATUS_WORD: Record<string, string> = { pending: "not started", queued: "waiting for a runner", running: "running", waiting: "waiting for approval", success: "succeeded", failed: "failed", cancelled: "cancelled", skipped: "skipped" };

function slot(h: H, key: string, cx: number, cy: number, r: number, state: SlotState) {
  const mark = state === "filled" ? h("path", { className: "fp-slot-mark", d: `M${cx - r * 0.36},${cy + r * 0.02} l${r * 0.26},${r * 0.28} l${r * 0.48},-${r * 0.56}` })
    : state === "rejected" ? h("path", { className: "fp-slot-mark", d: `M${cx - r * 0.3},${cy - r * 0.3} l${r * 0.6},${r * 0.6} M${cx + r * 0.3},${cy - r * 0.3} l-${r * 0.6},${r * 0.6}` }) : null;
  return h("g", { key, className: "fp-slot", "data-state": state }, h("circle", { cx, cy, r }), mark);
}

function capsule(h: H, x: number, y: number, label: string, state: string) {
  const w = Math.max(64, label.length * 7.4 + 24);
  return h("g", { className: "fp-capsule", "data-state": state, transform: `translate(${x} ${y})` },
    h("g", { className: "fp-capsule-body" },
      h("line", { className: "fp-stem", x1: 0, y1: -9, x2: 0, y2: -32 }),
      state === "landed" || state === "failed" ? null : h("rect", { className: "fp-ping", x: -w / 2, y: -58, width: w, height: 26, rx: 13 }),
      h("rect", { className: "fp-pill", x: -w / 2, y: -58, width: w, height: 26, rx: 13 }),
      h("text", { className: "fp-pill-text", x: 0, y: -40.5, textAnchor: "middle" }, label)),
    h("circle", { className: "fp-anchor", cx: 0, cy: 0, r: 4.5 }));
}

function tip(h: H, lane: FlightLane, scene: FlightScene) {
  const lines = lane.tip.slice(0, 6);
  const w = Math.min(320, Math.max(180, ...lines.map(l => l.length * 6.9 + 28)));
  const hgt = lines.length * 18 + 18;
  const x = Math.min(Math.max(8, lane.x), scene.width - w - 8);
  const above = lane.y - 34 - hgt >= 6;
  const y = above ? lane.y - 34 - hgt : lane.y + 34;
  return h("g", { className: "fp-tip", "aria-hidden": true, transform: `translate(${x} ${y})` },
    h("rect", { width: w, height: hgt, rx: 6 }),
    ...lines.map((l, i) => h("text", { key: i, className: i === 0 ? "fp-tip-title" : "fp-tip-line", x: 14, y: 23 + i * 18 }, l.length > 42 ? `${l.slice(0, 41)}…` : l)));
}

export function renderFlight(h: H, scene: FlightScene, o: FlightRenderOptions): unknown {
  const { width, height, y: Y } = scene;
  const glow = `${o.uid}-glow`, spot = `${o.uid}-spot`, bar = `${o.uid}-bar`;
  const delay = (x: number) => ({ animationDelay: `${Math.round((x / width) * 700)}ms` });
  const solid = (k: string) => k === "done" || k === "run" || k === "failed" || k === "idle";
  const lit = scene.tracks.filter(t => t.kind === "done" || t.kind === "run");
  const spotAt = scene.capsule ?? { x: width * 0.6, y: Y };
  const hovered = o.hover ? scene.lanes.find(l => l.nodeId === o.hover) ?? null : null;
  const t = scene.totals;
  const share = (ms: number) => (t.totalMs > 0 ? `${Math.max(0, (ms / t.totalMs) * 100).toFixed(2)}%` : "0%");

  const svg = h("svg", { className: "fp-svg", viewBox: `0 0 ${width} ${height}`, role: "group", "aria-label": "Flight path of this run", style: { minWidth: Math.round(width * 0.86), maxWidth: Math.round(width * 1.25), aspectRatio: `${width} / ${height}` } },
    h("defs", null,
      h("filter", { id: glow, filterUnits: "userSpaceOnUse", x: 0, y: 0, width, height }, h("feGaussianBlur", { stdDeviation: 5 })),
      h("radialGradient", { id: spot, gradientUnits: "userSpaceOnUse", cx: spotAt.x, cy: spotAt.y, r: 420 }, h("stop", { offset: 0, className: "fp-spot-a" }), h("stop", { offset: 1, className: "fp-spot-b" })),
      h("linearGradient", { id: bar, x1: 0, y1: 0, x2: 0, y2: 1 }, h("stop", { offset: 0, className: "fp-bar-a" }), h("stop", { offset: 0.5, className: "fp-bar-b" }), h("stop", { offset: 1, className: "fp-bar-a" }))),
    h("rect", { className: "fp-spot", x: 0, y: 0, width, height, fill: `url(#${spot})` }),
    h("g", { className: "fp-marks", "aria-hidden": true }, ...scene.marks.map(m => h("g", { key: m.id },
      h("line", { x1: m.x, y1: 56, x2: m.x, y2: height - 28 }),
      m.label ? h("text", { className: "fp-time", x: m.x + 6, y: 30 }, m.label) : null,
      m.environment ? h("text", { className: "fp-env", x: m.x + 6, y: m.label ? 48 : 30 }, m.environment) : null,
      ...m.ticks.map((tk, i) => h("line", { key: i, className: "fp-tick", x1: tk.x, y1: height - (tk.major ? 34 : 30), x2: tk.x, y2: height - 24 }))))),
    h("g", { className: "fp-glow", filter: `url(#${glow})`, "aria-hidden": true }, ...lit.map(tr => h("path", { key: tr.id, d: tr.d, "data-kind": tr.kind, "data-critical": tr.critical ? "true" : undefined, pathLength: 1, style: delay(tr.x) }))),
    h("g", { className: "fp-tracks", "aria-hidden": true }, ...scene.tracks.map(tr => h("path", { key: tr.id, d: tr.d, "data-kind": tr.kind, "data-critical": tr.critical ? "true" : undefined, "data-on": tr.nodeId && (tr.nodeId === o.hover || tr.nodeId === o.selected) ? "true" : undefined, ...(solid(tr.kind) ? { pathLength: 1, className: "fp-draw" } : { className: "fp-fade" }), style: delay(tr.x) })),
      ...scene.tracks.filter(tr => tr.kind === "run").map(tr => h("path", { key: `${tr.id}e`, className: "fp-energy", d: tr.d }))),
    h("g", { className: "fp-lights", "aria-hidden": true }, ...scene.lights.map(l => h("path", { key: l.id, d: l.d, pathLength: 100, style: { animationDuration: `${Math.round(1500 + l.lengthPx * 9)}ms`, animationDelay: `${900 + l.delayMs}ms` } }))),
    h("g", { className: "fp-stations", "aria-hidden": true }, ...scene.stations.map(s => h("circle", { key: s.id, cx: s.x, cy: s.y, r: s.r, "data-kind": s.kind }))),
    h("g", { className: "fp-gates" }, ...scene.gates.map(g => {
      const n = g.slots.length, gap = n > 3 ? 34 : 40;
      return h("g", { key: g.id, className: "fp-gate", "data-state": g.state, role: "img", "aria-label": `Approval gate ${g.title}: ${g.sub || g.state}` },
        h("rect", { className: "fp-field", x: g.cx - 27, y: Y - 84, width: 54, height: 168 }),
        h("rect", { className: "fp-bar", x: g.cx - 33, y: Y - 88, width: 6, height: 176, rx: 3, fill: `url(#${bar})` }),
        h("rect", { className: "fp-bar", x: g.cx + 27, y: Y - 88, width: 6, height: 176, rx: 3, fill: `url(#${bar})` }),
        ...g.slots.map((s, i) => slot(h, `${g.id}-${i}`, g.cx, Y + (i - (n - 1) / 2) * gap, 14, s)),
        h("text", { className: "fp-gate-title", x: g.cx, y: Y - 102, textAnchor: "middle" }, g.title),
        g.sub ? h("text", { className: "fp-gate-sub", x: g.cx, y: Y + 110, textAnchor: "middle" }, g.sub) : null);
    })),
    h("g", { className: "fp-lanes" }, ...scene.lanes.map(l => h("g", {
      key: l.nodeId, className: "fp-lane", role: "button", tabIndex: 0, "data-status": l.status, "data-selected": l.nodeId === o.selected ? "true" : undefined, "data-dim": l.critical ? undefined : "true",
      "aria-label": `${l.tip[0]}, ${STATUS_WORD[l.status] ?? l.status}. ${l.tip.slice(1).join(". ")}`, "aria-pressed": l.nodeId === o.selected,
      onClick: () => o.onSelect(l.nodeId), onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); o.onSelect(l.nodeId); } },
      onMouseEnter: () => o.onHover(l.nodeId), onMouseLeave: () => o.onHover(null), onFocus: () => o.onHover(l.nodeId), onBlur: () => o.onHover(null),
    },
      h("rect", { className: "fp-hit", x: l.x - 10, y: l.y - 28, width: l.w + 20, height: 56, rx: 6 }),
      l.usualX != null ? h("g", { className: "fp-usual" }, h("line", { x1: l.usualX, y1: l.y - 6, x2: l.usualX, y2: l.y + 6 })) : null,
      l.headX != null ? h("g", { className: "fp-head" }, h("circle", { className: "fp-head-ring", cx: l.headX, cy: l.y, r: 5 }), h("circle", { cx: l.headX, cy: l.y, r: 4 })) : null,
      l.failX != null ? h("path", { className: "fp-break", d: `M${l.failX - 4},${l.y - 4} l8,8 M${l.failX + 4},${l.y - 4} l-8,8` }) : null,
      h("text", { className: "fp-label", x: l.x, y: l.y - 12 }, l.title),
      h("text", { className: "fp-sub", x: l.x, y: l.y + 21 }, l.sub))),
      ...scene.more.map((m, i) => h("text", { key: `more${i}`, className: "fp-sub", x: m.x, y: m.y - 10 }, `+${m.count} more stage${m.count === 1 ? "" : "s"}`))),
    scene.capsule ? capsule(h, scene.capsule.x, scene.capsule.y, scene.capsule.label, scene.capsule.state) : null,
    hovered ? tip(h, hovered, scene) : null);

  const foot = h("div", { className: "fp-foot" },
    h("p", { className: "fp-foot-title" }, "Where the time went", h("span", null, ` ${flightDuration(t.totalMs)} so far`)),
    h("div", { className: "fp-bar-time", role: "img", "aria-label": `Running ${flightDuration(t.runningMs)}, waiting for a runner ${flightDuration(t.runnerWaitMs)}, waiting for people ${flightDuration(t.peopleWaitMs)}` },
      h("i", { "data-k": "run", style: { width: share(t.runningMs) } }), h("i", { "data-k": "runner", style: { width: share(t.runnerWaitMs) } }), h("i", { "data-k": "people", style: { width: share(t.peopleWaitMs) } })),
    h("ul", { className: "fp-legend" },
      h("li", { "data-k": "run" }, "Running", h("b", null, flightDuration(t.runningMs))),
      h("li", { "data-k": "runner" }, "Waiting for a runner", h("b", null, flightDuration(t.runnerWaitMs))),
      h("li", { "data-k": "people" }, "Waiting for people", h("b", null, flightDuration(t.peopleWaitMs))),
      h("li", { className: "fp-key" }, h("span", { className: "fp-key-dots", "aria-hidden": true }), "Dotted lead-in: waited for a runner"),
      h("li", { className: "fp-key" }, h("span", { className: "fp-key-tick", "aria-hidden": true }), "Tick: where the stage usually ends")));

  return h("div", { className: "fp", "data-capsule": scene.capsule?.state }, h("div", { className: "fp-scroll" }, svg), foot);
}

export function renderLayers(h: H, scene: LayersScene, o: FlightRenderOptions): unknown {
  const { width, height, angle } = scene;
  const glow = `${o.uid}-lglow`, top = `${o.uid}-ltop`, spot = `${o.uid}-lspot`;
  const cube = scene.cube;
  const lit = scene.paths.filter(p => p.kind === "done" || p.kind === "run");
  const block = (x: number, y: number, label: string, state: string) => {
    const hh = 20, w = 17, d = 9;
    return h("g", { className: "ly-cube", "data-state": state },
      h("ellipse", { className: "ly-shadow", cx: x, cy: y + 6, rx: 20, ry: 6 }),
      h("g", { className: "ly-cube-body" },
        h("polygon", { points: `${x},${y - hh - d} ${x + w},${y - hh} ${x},${y - hh + d} ${x - w},${y - hh}`, fill: `url(#${top})` }),
        h("polygon", { className: "ly-cube-l", points: `${x - w},${y - hh} ${x},${y - hh + d} ${x},${y + d - 4} ${x - w},${y - 4}` }),
        h("polygon", { className: "ly-cube-r", points: `${x + w},${y - hh} ${x},${y - hh + d} ${x},${y + d - 4} ${x + w},${y - 4}` }),
        h("text", { className: "ly-cube-text", x: x - 28, y: y - hh + 4, textAnchor: "end" }, label)));
  };
  const svg = h("svg", { className: "fp-svg ly-svg", viewBox: `0 0 ${width} ${height}`, role: "group", "aria-label": "This run by environment", style: { minWidth: 900, maxWidth: Math.round(width * 1.25), aspectRatio: `${width} / ${height}` } },
    h("defs", null,
      h("filter", { id: glow, filterUnits: "userSpaceOnUse", x: 0, y: 0, width, height }, h("feGaussianBlur", { stdDeviation: 5 })),
      h("linearGradient", { id: top, x1: 0, y1: 0, x2: 1, y2: 1 }, h("stop", { offset: 0, className: "ly-top-a" }), h("stop", { offset: 1, className: "ly-top-b" })),
      h("radialGradient", { id: spot, gradientUnits: "userSpaceOnUse", cx: cube?.x ?? width / 2, cy: cube?.y ?? height / 2, r: 380 }, h("stop", { offset: 0, className: "fp-spot-a" }), h("stop", { offset: 1, className: "fp-spot-b" }))),
    h("rect", { className: "fp-spot", x: 0, y: 0, width, height, fill: `url(#${spot})` }),
    ...scene.floors.map((f, i) => h("g", { key: f.id, className: "ly-floor", "data-reached": f.reached ? "true" : undefined, "data-status": f.status, style: { animationDelay: `${i * 120}ms` } },
      h("polygon", { className: "ly-plane", points: f.points }),
      ...f.grid.map((g, k) => h("line", { key: k, className: "ly-grid", x1: g[0], y1: g[1], x2: g[2], y2: g[3] })),
      h("circle", { className: "ly-dot", cx: f.labelX + 4, cy: f.labelY - 20, r: 3.5 }),
      h("text", { className: "ly-name", x: f.labelX, y: f.labelY + 4 }, f.name.length > 18 ? `${f.name.slice(0, 17)}…` : f.name),
      h("text", { className: "ly-sub", x: f.labelX, y: f.labelY + 23 }, f.sub))),
    h("g", { className: "fp-glow ly-glow", filter: `url(#${glow})`, "aria-hidden": true }, ...lit.map(p => h("polyline", { key: p.id, points: p.points, "data-kind": p.kind })),
      ...scene.lifts.filter(l => l.open).map(l => h("line", { key: l.id, x1: l.x, y1: l.y1, x2: l.x, y2: l.y2, "data-kind": "done" }))),
    h("g", { className: "ly-paths", "aria-hidden": true }, ...scene.paths.map(p => h("polyline", { key: p.id, points: p.points, "data-kind": p.kind }))),
    ...scene.lifts.map(l => {
      const n = l.gate?.slots.length ?? 0;
      return h("g", { key: l.id, className: "ly-lift", "data-open": l.open ? "true" : undefined, "data-state": l.gate?.state },
        h("line", { className: "ly-beam", x1: l.x, y1: l.y1, x2: l.x, y2: l.y2 }),
        l.open ? h("line", { className: "ly-rise", x1: l.x, y1: l.y1, x2: l.x, y2: l.y2, pathLength: 100 }) : null,
        l.gate ? h("ellipse", { className: "ly-ring", cx: l.x, cy: l.cy, rx: 19, ry: 6.5 }) : null,
        ...(l.gate?.slots ?? []).map((s, i) => slot(h, `${l.id}-${i}`, l.x + 40 + i * 30, l.cy, 11, s)),
        l.gate ? h("text", { className: "fp-gate-title", x: l.x + 36 + n * 30, y: l.cy - 3 }, l.gate.title) : null,
        l.gate?.sub ? h("text", { className: "fp-gate-sub", x: l.x + 36 + n * 30, y: l.cy + 15 }, l.gate.sub) : null);
    }),
    h("g", { className: "ly-nodes" }, ...scene.nodes.map(n => {
      const dot = h("circle", { cx: n.x, cy: n.y, r: n.nodeId ? 5 : 4, "data-kind": n.kind });
      if (!n.nodeId) return h("g", { key: n.id, className: "ly-node", "aria-hidden": true }, dot);
      const id = n.nodeId;
      return h("g", { key: n.id, className: "ly-node", role: "button", tabIndex: 0, "data-selected": id === o.selected ? "true" : undefined, "aria-label": n.tip.join(", "), "aria-pressed": id === o.selected,
        onClick: () => o.onSelect(id), onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); o.onSelect(id); } } },
        h("title", null, n.tip.join(" · ")), h("circle", { className: "ly-hit", cx: n.x, cy: n.y, r: 16 }), dot,
        n.label ? h("text", { className: "ly-label", x: n.x + 12, y: n.y + (n.below ? n.offset : -9), transform: `rotate(${angle} ${n.x} ${n.y})` }, n.label, n.time ? h("tspan", { className: "ly-time", dx: 8 }, n.time) : null) : null);
    })),
    cube ? block(cube.x, cube.y, cube.label, cube.state) : null);
  return h("div", { className: "fp ly" }, h("div", { className: "fp-scroll" }, svg));
}
