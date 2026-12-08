/**
 * Draws the Cover scene (lib/releaseops/ruleCover.ts). Takes the caller's `createElement` as `h` and uses
 * no hooks, like the other pictures; the wrapper owns the width and which crossing is open.
 */
import { CV_CONTROLS, type CvScene } from "./ruleCover";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

export interface CvRenderOptions {
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** Takes the viewer to the rules list from a close-up. */
  onOpenRules?: () => void;
  /** Given when the viewer may add rules: a ring without a rule then offers to add one for exactly that pair. */
  onAddRule?: (repositoryId: string, environmentId: string) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CvH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

const n = (v: number) => v.toFixed(1);
const R = 15;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** One of the nine arcs of a ring, with a small gap on each side. */
function arc(cx: number, cy: number, i: number): string {
  const step = (Math.PI * 2) / CV_CONTROLS.length; const gap = 0.13;
  const a0 = -Math.PI / 2 + i * step + gap; const a1 = -Math.PI / 2 + (i + 1) * step - gap;
  return `M${n(cx + R * Math.cos(a0))} ${n(cy + R * Math.sin(a0))}A${R} ${R} 0 0 1 ${n(cx + R * Math.cos(a1))} ${n(cy + R * Math.sin(a1))}`;
}

export function renderRuleCover(h: CvH, scene: CvScene, opts: CvRenderOptions = {}) {
  const svg: unknown[] = [];
  for (const column of scene.columns) {
    svg.push(h("text", { key: `c${column.id}`, className: "cv-col", x: n(column.x), y: 18, textAnchor: "middle" }, clip(column.name, 20)));
    svg.push(h("text", { key: `ct${column.id}`, className: "cv-tier", "data-production": column.production ? "true" : undefined, x: n(column.x), y: 34, textAnchor: "middle" }, column.tier));
  }
  for (const row of scene.rows) {
    svg.push(h("path", { key: `rl${row.id}`, className: "cv-rowline", d: `M0 ${n(row.y + 32)}H${scene.width}` }));
    svg.push(h("text", { key: `r${row.id}`, className: "cv-repo", x: 0, y: n(row.y + 1) }, clip(row.name, 32)));
  }
  for (const cell of scene.cells) {
    const cy = cell.y - 6;
    const parts: unknown[] = [h("title", { key: "t" }, cell.label)];
    parts.push(h("rect", { key: "hit", className: "cu-hit", x: n(cell.x - 44), y: n(cell.y - 28), width: 88, height: 56, rx: 6 }));
    if (cell.state === "ruled") {
      for (const [i, on] of cell.on.entries()) parts.push(h("path", { key: `a${i}`, className: "cv-arc", "data-on": on ? "true" : undefined, d: arc(cell.x, cy, i) }));
      parts.push(h("text", { key: "n", className: "cv-count", x: n(cell.x), y: n(cy + 4), textAnchor: "middle" }, String(cell.count)));
      parts.push(h("text", { key: "c", className: "cv-caption", x: n(cell.x), y: n(cell.y + 24), textAnchor: "middle" }, clip(cell.caption, 16)));
    } else {
      parts.push(h("circle", { key: "o", className: "cv-empty", "data-state": cell.state, cx: n(cell.x), cy: n(cy), r: R }));
      if (cell.state === "refused") parts.push(h("path", { key: "x", className: "cv-bar", d: `M${n(cell.x - 6)} ${n(cy)}H${n(cell.x + 6)}` }));
      parts.push(h("text", { key: "c", className: "cv-caption", "data-state": cell.state, x: n(cell.x), y: n(cell.y + 24), textAnchor: "middle" }, cell.state === "refused" ? "refuses deploys" : "no rule"));
    }
    svg.push(h("g", { key: `g${cell.id}`, className: "cv-cell", ...closeUpPick(cell.id, opts.selectedId, opts.onSelect, `${cell.label}. Open the close-up.`) }, ...parts));
  }
  if (scene.rows.length === 0 || scene.columns.length === 0) svg.push(h("text", { key: "none", className: "cv-caption", x: 0, y: 72 }, "Nothing to cover yet."));

  const key = (cls: string, label: string) => h("span", { key: label, className: "cv-key" }, h("i", { className: cls }), label);
  const picked = opts.closeUp;
  // The next step sits in the close-up: add the missing rule for exactly this pair, or go and read the ones it has.
  const pickedCell = picked ? scene.cells.find((c) => c.id === picked.id) : undefined;
  const pickedAction = pickedCell && pickedCell.state !== "ruled" && opts.onAddRule
    ? { label: "Add a rule here", onClick: () => opts.onAddRule?.(pickedCell.repositoryId, pickedCell.environmentId) }
    : opts.onOpenRules ? { label: "Go to the rules", onClick: () => opts.onOpenRules?.() } : null;
  const hidden = [scene.hiddenRows > 0 ? `${scene.hiddenRows} more ${scene.hiddenRows === 1 ? "repository" : "repositories"}` : null, scene.hiddenColumns > 0 ? `${scene.hiddenColumns} more ${scene.hiddenColumns === 1 ? "environment" : "environments"}` : null].filter(Boolean).join(" and ");
  return h("section", { className: "cv", "aria-label": "Cover" },
    h("div", { className: "cv-head" },
      h("div", { className: "cv-titles" },
        h("span", { className: "cv-eyebrow" }, "Cover"),
        h("p", { className: "cv-headline" }, scene.headline),
        h("p", { className: "cv-sub" }, scene.sub)),
      h("div", { className: "cv-keys" }, key("cv-key-on", "a control every deploy must show"), key("cv-key-open", "no rule, deploys unchecked"), key("cv-key-refused", "no rule, production refuses"))),
    h("div", { className: "cv-scroll" },
      h("svg", { className: "cv-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg)),
    opts.onSelect && scene.cells.length > 0 && !picked ? h("p", { className: "cu-hint" }, "Each ring has nine segments, one per control. Click a ring to see which ones are required.") : null,
    picked ? renderCloseUp(h, picked, { onClose: () => opts.onSelect?.(null), action: pickedAction }) : null,
    hidden ? h("p", { className: "cv-more" }, `${hidden} are counted above and listed in the rules below.`) : null);
}
