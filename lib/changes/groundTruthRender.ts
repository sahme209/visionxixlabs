/**
 * Draws the Ground truth scene (lib/changes/groundTruth.ts). The cockpit and the desktop app each
 * bundle their own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks;
 * the two thin wrappers own the state (measured width, which change is selected).
 */
import { tetherPath, type GtDot, type GtRailNode, type GtScene } from "./groundTruth";
import type { CloseUp } from "../closeUp/closeUp";
import { renderCloseUp } from "../closeUp/closeUpRender";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GtH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export interface GtRenderOptions {
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Opens the list row where an unexplained change is reviewed. */
  onReview?: (observedChangeId: string) => void;
  /** More changes exist in the period than the picture holds (the API returns the newest 50). */
  truncatedOf?: number;
  /** The close-up of the mark the person clicked; it takes the place of the one-line summary. */
  closeUp?: CloseUp | null;
  onClose?: () => void;
}

const key = (event: { key: string; preventDefault(): void }, act: () => void) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); act(); } };

export function renderGroundTruth(h: GtH, scene: GtScene, opts: GtRenderOptions) {
  const { gateY, railY, x0, x1 } = scene;
  const railById = new Map(scene.rail.map((n) => [n.id, n]));
  const selectedDot = scene.dots.find((d) => d.id === opts.selectedId) ?? null;
  const selectedRail = selectedDot ? null : scene.rail.find((n) => n.id === opts.selectedId) ?? null;
  const litRail = selectedDot?.railId ?? selectedRail?.id ?? null;
  const pick = (id: string) => ({ role: "button", tabIndex: 0, onClick: () => opts.onSelect(id), onKeyDown: (e: { key: string; preventDefault(): void }) => key(e, () => opts.onSelect(id)) });
  const svg: unknown[] = [];

  svg.push(h("defs", { key: "defs" },
    h("filter", { id: "gt-glow", filterUnits: "userSpaceOnUse", x: 0, y: 0, width: scene.width, height: scene.height },
      h("feGaussianBlur", { stdDeviation: 4, result: "b" }), h("feMerge", null, h("feMergeNode", { in: "b" }), h("feMergeNode", { in: "SourceGraphic" })))));

  for (const t of scene.ticks) {
    svg.push(h("line", { key: `tl${t.x}`, className: "gt-grid", x1: t.x, x2: t.x, y1: 44, y2: railY + 28 }));
    svg.push(h("text", { key: `tt${t.x}`, className: "gt-tick", x: t.x + 6, y: 36 }, t.label));
  }
  svg.push(h("text", { key: "e1", className: "gt-eyebrow", x: 16, y: 36 }, "WHAT ACTUALLY HAPPENED"));
  svg.push(h("text", { key: "e2", className: "gt-eyebrow", x: 16, y: railY - 30 }, "WHAT V19 APPROVED"));

  for (const lane of scene.lanes) {
    svg.push(h("text", { key: `ll${lane.key}`, className: "gt-lane-label", x: 16, y: lane.y - 2 }, clipTo(lane.label, scene.labelWidth)));
    svg.push(h("text", { key: `ls${lane.key}`, className: "gt-lane-sub", x: 16, y: lane.y + 15 }, clipTo(lane.sub, scene.labelWidth)));
    const solidEnd = lane.silentFromX ?? x1;
    if (solidEnd > x0) svg.push(h("line", { key: `la${lane.key}`, className: "gt-lane", x1: x0, x2: solidEnd, y1: lane.y, y2: lane.y }));
    if (lane.silentFromX !== null) {
      svg.push(h("line", { key: `lq${lane.key}`, className: "gt-lane-silent", x1: lane.silentFromX, x2: x1, y1: lane.y, y2: lane.y }));
      svg.push(h("circle", { key: `lqd${lane.key}`, className: "gt-silent-dot", cx: lane.silentFromX, cy: lane.y, r: 3.5 }));
      const right = lane.silentFromX > x1 - 190;
      if (lane.state !== "never") svg.push(h("text", { key: `lqt${lane.key}`, className: "gt-note-strong", x: right ? x1 : lane.silentFromX + 10, y: lane.y + 19, textAnchor: right ? "end" : "start" }, "No signal since then"));
    }
  }

  svg.push(h("line", { key: "gate", className: "gt-gate", x1: x0, x2: x1, y1: gateY, y2: gateY }));
  svg.push(h("text", { key: "gl", className: "gt-lane-label", x: 16, y: gateY - 2 }, "The gate"));
  svg.push(h("text", { key: "gs", className: "gt-lane-sub", x: 16, y: gateY + 15 }, "checks and approvals"));
  svg.push(h("line", { key: "rail", className: "gt-rail", x1: x0, x2: x1, y1: railY, y2: railY, filter: "url(#gt-glow)" }));
  svg.push(h("text", { key: "rl", className: "gt-lane-label", x: 16, y: railY - 2 }, "Deployments and changes"));
  svg.push(h("text", { key: "rs", className: "gt-lane-sub", x: 16, y: railY + 15 }, "that passed through V19"));

  // Tethers first, so dots and nodes sit on top.
  for (const d of scene.dots) {
    const node = d.railId ? railById.get(d.railId) : undefined;
    if (!node) continue;
    svg.push(h("path", { key: `t${d.id}`, className: "gt-tether", "data-lit": litRail === node.id || undefined, d: tetherPath(d, node.x, gateY, railY) }));
  }

  for (const n of scene.rail) svg.push(railNode(h, n, scene, opts.selectedId === n.id || litRail === n.id, pick));

  for (const d of scene.dots) {
    const selected = d.id === opts.selectedId;
    const g: unknown[] = [];
    if (d.kind !== "tied") {
      const endY = d.y + (gateY - d.y) * 0.5;
      g.push(h("line", { key: "s", className: "gt-loose-stub", "data-live": d.kind === "loose" || undefined, x1: d.x, x2: d.x, y1: d.y + 7, y2: endY }));
      g.push(h("line", { key: "c", className: "gt-loose-cap", x1: d.x - 5, x2: d.x + 5, y1: endY, y2: endY }));
      if (d.kind === "loose") g.push(h("circle", { key: "h", className: "gt-halo", cx: d.x, cy: d.y, r: 12 }));
    }
    g.push(h("circle", { key: "d", className: "gt-dot", cx: d.x, cy: d.y, r: d.kind === "tied" ? 4.5 : 5.5 }));
    g.push(h("circle", { key: "hit", className: "gt-hit", cx: d.x, cy: d.y, r: 12 }));
    svg.push(h("g", { key: `d${d.id}`, className: "gt-pick", "data-kind": d.kind, "data-selected": selected || undefined, "aria-label": d.title, "aria-pressed": selected, ...pick(d.id) }, h("title", { key: "t" }, d.title), ...g));
  }

  const c = scene.counts;
  const legend = h("div", { className: "gt-legend" },
    legendItem(h, "tied", "Tied to an approval", c.tied),
    legendItem(h, "loose", "Nobody approved it", c.loose + c.reviewed),
    legendItem(h, "refused", "Asked, refused at the gate", c.refused),
    c.halted > 0 ? legendItem(h, "halted", "Stopped after the gate", c.halted) : null,
    c.silent > 0 ? legendItem(h, "silent", "Watch gone silent", c.silent) : null,
    h("span", { className: "gt-legend-note" }, opts.truncatedOf && opts.truncatedOf > scene.dots.length ? `Showing the newest ${scene.dots.length} of ${opts.truncatedOf} changes.` : scene.hiddenLanes > 0 ? `${scene.hiddenLanes} quieter ${scene.hiddenLanes === 1 ? "source is" : "sources are"} in the list below.` : "Select any point to read it."));

  return h("div", { className: "gt" },
    h("svg", { className: "gt-svg", viewBox: `0 0 ${scene.width} ${scene.height}`, width: scene.width, height: scene.height, role: "group", "aria-label": `Production changes, last 30 days: ${c.tied} tied to an approval, ${c.loose + c.reviewed} nobody approved, ${c.refused} refused at the gate` }, ...svg),
    opts.closeUp
      ? renderCloseUp(h, opts.closeUp, { onClose: opts.onClose, action: selectedDot?.kind === "loose" && opts.onReview ? { label: "Review this change", onClick: () => opts.onReview?.(selectedDot.id) } : null })
      : detail(h, selectedDot, selectedRail, opts),
    legend);
}

function railNode(h: GtH, n: GtRailNode, scene: GtScene, lit: boolean, pick: (id: string) => Record<string, unknown>) {
  const { gateY, railY } = scene;
  const g: unknown[] = [h("title", { key: "t" }, `${n.title}${n.note ? ` (${n.note})` : ""}`)];
  const passed = n.state === "applied" || n.state === "passed" || n.state === "halted" || n.state === "failed";
  if (n.state === "refused") {
    g.push(h("line", { key: "s", className: "gt-stub", x1: n.x, x2: n.x, y1: railY, y2: gateY + 10 }));
    g.push(h("line", { key: "c", className: "gt-stop", x1: n.x - 7, x2: n.x + 7, y1: gateY + 9, y2: gateY + 9 }));
  } else if (n.state === "waiting") {
    g.push(h("line", { key: "s", className: "gt-stub", x1: n.x, x2: n.x, y1: railY, y2: gateY + 6 }));
    g.push(h("circle", { key: "c", className: "gt-wait", cx: n.x, cy: gateY, r: 5 }));
  } else if (passed) {
    g.push(h("line", { key: "s", className: "gt-up", x1: n.x, x2: n.x, y1: railY, y2: gateY }));
    g.push(h("circle", { key: "r", className: "gt-gate-ring", cx: n.x, cy: gateY, r: 4 }));
    if (n.state === "halted" || n.state === "failed") {
      g.push(h("line", { key: "u", className: "gt-up", x1: n.x, x2: n.x, y1: gateY - 4, y2: gateY - 44 }));
      g.push(h("line", { key: "c", className: "gt-halt", x1: n.x - 7, x2: n.x + 7, y1: gateY - 44, y2: gateY - 44 }));
    }
  }
  if (n.note && n.showLabel) {
    const right = n.x > scene.x1 - 150;
    const y = n.state === "refused" || n.state === "waiting" ? gateY + 32 : gateY - 54;
    g.push(h("text", { key: "n", className: "gt-note", x: right ? n.x - 10 : n.x + 10, y, textAnchor: right ? "end" : "start" }, n.note));
  }
  g.push(h("circle", { key: "d", className: "gt-rail-dot", cx: n.x, cy: railY, r: 5 }));
  if (n.showLabel) g.push(h("text", { key: "l", className: "gt-rail-label", x: n.x, y: railY + 24, textAnchor: "middle" }, n.label));
  g.push(h("circle", { key: "hit", className: "gt-hit", cx: n.x, cy: railY, r: 12 }));
  return h("g", { key: `r${n.id}`, className: "gt-pick gt-rail-node", "data-state": n.state, "data-selected": lit || undefined, "aria-label": `${n.title}${n.note ? `, ${n.note}` : ""}`, ...pick(n.id) }, ...g);
}

function detail(h: GtH, dot: GtDot | null, node: GtRailNode | null, opts: GtRenderOptions) {
  if (dot) {
    const state = dot.kind === "tied" ? "Tied to an approval" : dot.kind === "reviewed" ? "Nobody approved it · reviewed" : "Nobody approved it";
    return h("div", { className: "gt-detail", "data-kind": dot.kind, role: "status" },
      h("span", { className: "gt-detail-state" }, h("i", { className: "gt-key", "data-kind": dot.kind === "tied" ? "tied" : "loose" }), state),
      h("span", { className: "gt-detail-main" }, h("code", null, dot.actor), h("code", { className: "gt-detail-what" }, dot.what)),
      h("span", { className: "gt-detail-meta" }, `${dot.environment} · ${dot.source} · ${dot.when}`),
      dot.kind === "loose" && opts.onReview ? h("button", { type: "button", className: "gt-review", onClick: () => opts.onReview?.(dot.id) }, "Review this change") : null);
  }
  if (node) {
    const state = node.state === "applied" ? "Applied" : node.state === "passed" ? "Passed the gate" : node.state === "waiting" ? "Waiting at the gate" : node.state === "refused" ? "Refused at the gate" : node.state === "halted" ? "Halted by a health check" : "Did not complete";
    return h("div", { className: "gt-detail", role: "status" },
      h("span", { className: "gt-detail-state" }, h("i", { className: "gt-key", "data-kind": node.state === "refused" ? "refused" : node.state === "halted" || node.state === "failed" || node.state === "waiting" ? "halted" : "tied" }), state),
      h("span", { className: "gt-detail-main" }, h("span", null, node.title), node.note ? h("span", { className: "gt-detail-what" }, node.note) : null),
      h("span", { className: "gt-detail-meta" }, `${node.detail ? `${node.detail} · ` : ""}${node.when}`));
  }
  return h("div", { className: "gt-detail", role: "status" }, h("span", { className: "gt-detail-meta" }, "Every change that reaches production through V19 passes the gate. Anything that did not is shown loose, in red."));
}

function legendItem(h: GtH, kind: string, label: string, count: number) {
  return h("span", { className: "gt-legend-item" }, h("i", { className: "gt-key", "data-kind": kind }), label, h("b", null, String(count)));
}

/** Lane labels are drawn in SVG, which cannot wrap or ellipsize by itself. */
function clipTo(text: string, widthPx: number): string {
  const max = Math.max(8, Math.floor(widthPx / 7.2));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
