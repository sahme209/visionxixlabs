/**
 * Draws the Reach scene (lib/reach/reach.ts). Takes the caller's `createElement` as `h` and uses no hooks,
 * like the other pictures; the wrapper owns the width and which node is open.
 */
import type { RhScene } from "./reach";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

export interface RhRenderOptions { selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null; footer?: string | null }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RhH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

const n = (v: number) => v.toFixed(1);
const ORIGIN_H = 52;
const PILL_H = 24;

export function renderReach(h: RhH, scene: RhScene, opts: RhRenderOptions = {}) {
  const svg: unknown[] = [];
  const ox = scene.origin.x; const oy = scene.origin.y; const ow = scene.laneX - 56;
  // Threads from the change to each lane: one gentle curve each, brighter where the lane has something.
  for (const row of scene.rows) {
    const x0 = ox + ow; const x1 = scene.laneX - 6; const mid = (x0 + x1) / 2;
    svg.push(h("path", { key: `t${row.lane}`, className: "rh-thread", "data-empty": row.count === 0 ? "true" : undefined, d: `M${n(x0)} ${n(oy)}C${n(mid)} ${n(oy)} ${n(mid)} ${n(row.y)} ${n(x1)} ${n(row.y)}` }));
    svg.push(h("text", { key: `l${row.lane}`, className: "rh-lane", x: scene.laneX, y: n(row.y + 4) }, row.label));
    if (row.empty) svg.push(h("text", { key: `e${row.lane}`, className: "rh-empty", x: scene.laneX + 84, y: n(row.y + 4) }, row.empty));
  }
  svg.push(h("rect", { key: "o", className: "rh-origin", x: ox + 0.5, y: n(oy - ORIGIN_H / 2), width: ow - 1, height: ORIGIN_H, rx: 10 }));
  svg.push(h("text", { key: "ot", className: "rh-origin-title", x: ox + 14, y: n(oy - 3) }, scene.origin.title));
  svg.push(h("text", { key: "os", className: "rh-origin-sub", x: ox + 14, y: n(oy + 14) }, scene.origin.sub));
  for (const node of scene.nodes) {
    const parts: unknown[] = [h("title", { key: "t" }, `${node.label} (${node.source === "inferred" ? "inferred from file names" : node.source === "read" ? "read from the change's own text" : node.source === "label" ? "from an environment label" : "recorded"})`)];
    parts.push(h("rect", { key: "p", className: "rh-pill", "data-source": node.source, "data-tone": node.tone, x: n(node.x), y: n(node.y - PILL_H / 2), width: node.w, height: PILL_H, rx: PILL_H / 2 }));
    parts.push(h("circle", { key: "d", className: "rh-dot", "data-source": node.source, "data-tone": node.tone, cx: n(node.x + 11), cy: n(node.y), r: 3 }));
    parts.push(h("text", { key: "x", className: "rh-node", x: n(node.x + 19), y: n(node.y + 4) }, node.label));
    svg.push(h("g", { key: node.id, className: "rh-pick", ...closeUpPick(node.id, opts.selectedId, opts.onSelect, `${node.label}. Open the close-up.`) }, ...parts));
  }
  for (const row of scene.rows) if (row.hidden > 0 && !row.empty) {
    const last = [...scene.nodes].reverse().find((x) => x.lane === row.lane);
    if (last) svg.push(h("text", { key: `m${row.lane}`, className: "rh-more", x: n(last.x + last.w + 8), y: n(row.y + 4) }, `+${row.hidden}`));
  }
  svg.push(h("text", { key: "hl", className: "rh-lane", x: scene.laneX, y: n(scene.beadY + 4) }, "Last times"));
  if (scene.beads.length === 0) svg.push(h("text", { key: "he", className: "rh-empty", x: scene.laneX + 84, y: n(scene.beadY + 4) }, "Nothing shipped here before on record."));
  for (const bead of scene.beads) {
    svg.push(h("g", { key: bead.id, className: "rh-pick", ...closeUpPick(bead.id, opts.selectedId, opts.onSelect, `${bead.label}. Open the close-up.`) },
      h("title", { key: "t" }, bead.label),
      h("rect", { key: "hit", className: "cu-hit", x: n(bead.x - 12), y: n(scene.beadY - 12), width: 24, height: 24, rx: 6 }),
      h("circle", { key: "b", className: "rh-bead", "data-outcome": bead.outcome, cx: n(bead.x), cy: n(scene.beadY), r: 6.5 })));
  }

  const key = (cls: string, label: string) => h("span", { key: label, className: "rh-key" }, h("i", { className: cls }), label);
  const picked = opts.closeUp;
  return h("section", { className: "rh", "aria-label": "Reach" },
    h("div", { className: "rh-head" },
      h("div", { className: "rh-titles" },
        h("span", { className: "rh-eyebrow" }, "Reach"),
        h("p", { className: "rh-headline" }, scene.headline),
        scene.sub ? h("p", { className: "rh-sub" }, scene.sub) : null,
        h("p", { className: "rh-sub" }, scene.history)),
      h("div", { className: "rh-keys" },
        key("rh-key-recorded", "recorded by V19"),
        key("rh-key-label", "from an environment label"),
        scene.hasRead ? key("rh-key-read", "read from the change's own text") : null,
        scene.hasInferred ? key("rh-key-inferred", "inferred from file names") : null)),
    h("div", { className: "rh-scroll" },
      h("svg", { className: "rh-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.history}` }, ...svg)),
    opts.onSelect && !picked && (scene.nodes.length > 0 || scene.beads.length > 0) ? h("p", { className: "cu-hint" }, "Click anything it reaches, or a past release, to see what V19 recorded about it.") : null,
    picked ? renderCloseUp(h, picked, { onClose: () => opts.onSelect?.(null) }) : null,
    opts.footer ? h("p", { className: "rh-footer" }, opts.footer) : null);
}
