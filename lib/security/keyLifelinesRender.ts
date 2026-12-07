/**
 * Draws the Key lifelines scene (lib/security/keyLifelines.ts). The cockpit and the desktop app each
 * bundle their own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks;
 * the wrappers own the clock, the width, the open key and what Rotate and Revoke do.
 */
import type { KlNeed, KlScene } from "./keyLifelines";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type KlH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export interface KlRenderOptions {
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** What a need's button does; without it the needs are listed with no buttons. */
  onNeed?: (need: KlNeed) => void;
}

const n = (v: number) => v.toFixed(1);

export function renderKeyLifelines(h: KlH, scene: KlScene, opts: KlRenderOptions = {}) {
  const { railX0, railX1, nowX } = scene;
  const bottom = scene.height - 8;
  const svg: unknown[] = [];
  for (const [i, tick] of scene.ticks.entries()) {
    svg.push(h("path", { key: `g${i}`, className: "kl-grid", d: `M${n(tick.x)} 28V${n(bottom)}` }));
    svg.push(h("text", { key: `gl${i}`, className: "kl-tick", x: n(tick.x), y: 18, textAnchor: "middle" }, tick.label));
  }
  if (scene.rows.length === 0) {
    svg.push(h("path", { key: "empty", className: "kl-none", d: `M${n(railX0)} 60H${n(railX1)}` }));
    svg.push(h("text", { key: "emptyl", className: "kl-note", x: n(railX0), y: 82 }, "No keys yet."));
  }
  for (const row of scene.rows) {
    const { y } = row; const k = row.id;
    const ended = row.state === "expired" || row.state === "revoked";
    svg.push(h("text", { key: `w${k}`, className: "kl-name", "data-ended": ended ? "true" : undefined, x: 0, y: n(y - 1) }, row.name));
    svg.push(h("text", { key: `p${k}`, className: "kl-prefix", x: 0, y: n(y + 14) }, `${row.prefix}…`));
    const line: unknown[] = [h("title", { key: "t" }, `${row.name}: ${row.detail}`)];
    const startX = row.clippedStart ? row.x0 : row.x0 + 6;
    line.push(h("rect", { key: "hit", className: "cu-hit", x: n(row.x0 - 8), y: n(y - 15), width: n(Math.max(24, row.x1 - row.x0 + 16)), height: 30, rx: 6 }));
    if (!row.clippedStart) line.push(h("circle", { key: "s", className: "kl-start", cx: n(row.x0), cy: n(y), r: 4 }));
    if (row.xNow !== null) {
      line.push(h("path", { key: "past", className: "kl-past", d: `M${n(startX)} ${n(y)}H${n(row.xNow)}` }));
      line.push(h("path", { key: "left", className: row.state === "handed_over" ? "kl-over" : "kl-left", "data-tone": row.tone, d: `M${n(row.xNow)} ${n(y)}H${n(row.x1)}` }));
    } else if (row.xCut !== null) {
      line.push(h("path", { key: "past", className: "kl-past", d: `M${n(startX)} ${n(y)}H${n(row.xCut)}` }));
      line.push(h("path", { key: "cut", className: "kl-stop", "data-cut": "true", d: `M${n(row.xCut)} ${n(y - 6)}V${n(y + 6)}` }));
      if (row.x1 > row.xCut + 6) line.push(h("path", { key: "gone", className: "kl-gone", d: `M${n(row.xCut + 6)} ${n(y)}H${n(row.x1)}` }));
    } else {
      line.push(h("path", { key: "past", className: "kl-past", d: `M${n(startX)} ${n(y)}H${n(row.x1)}` }));
    }
    if (row.xCut === null) line.push(h("path", { key: "end", className: "kl-stop", "data-tone": ended ? undefined : row.tone, d: `M${n(row.x1)} ${n(y - 7)}V${n(y + 7)}` }));
    if (row.xUsed !== null) line.push(h("path", { key: "used", className: "kl-used", d: `M${n(row.xUsed)} ${n(y - 4)}L${n(row.xUsed + 4)} ${n(y)}L${n(row.xUsed)} ${n(y + 4)}L${n(row.xUsed - 4)} ${n(y)}Z` }));
    svg.push(h("g", { key: `l${k}`, className: "kl-key", ...closeUpPick(row.id, opts.selectedId, opts.onSelect, `${row.name}: ${row.note}. Open the close-up.`) }, ...line));
    svg.push(h("text", { key: `n${k}`, className: "kl-note", "data-tone": ended ? undefined : row.tone, x: n(railX1 + 10), y: n(y + 4) }, row.note));
  }
  svg.push(h("path", { key: "now", className: "kl-now", d: `M${n(nowX)} 24V${n(bottom)}` }));
  svg.push(h("rect", { key: "nowp", className: "kl-now-pill", x: n(nowX - 20), y: 5, width: 40, height: 18, rx: 9 }));
  svg.push(h("text", { key: "nowl", className: "kl-now-label", x: n(nowX), y: 18, textAnchor: "middle" }, "today"));

  const needs = scene.needs.length === 0 ? null : h("ol", { className: "kl-needs", "aria-label": "Keys that need you, most urgent first" }, ...scene.needs.map((need, i) =>
    h("li", { key: `${need.kind}${need.keyId}`, className: "kl-need", "data-tone": need.tone },
      h("span", { className: "kl-need-mark", "aria-hidden": "true" }),
      h("span", { className: "kl-need-body" },
        h("span", { className: "kl-need-title" }, need.title),
        h("span", { className: "kl-need-detail" }, need.detail)),
      opts.onNeed ? h("button", { type: "button", className: i === 0 ? "kl-act" : "kl-act kl-act-quiet", onClick: () => opts.onNeed?.(need) }, need.action) : null)));

  const key = (cls: string, label: string) => h("span", { key: label, className: "kl-key-item" }, h("i", { className: cls }), label);
  return h("section", { className: "kl", "aria-label": "Key lifelines" },
    h("div", { className: "kl-head" },
      h("div", { className: "kl-titles" },
        h("span", { className: "kl-eyebrow" }, "Key lifelines"),
        h("p", { className: "kl-headline" }, scene.headline),
        h("p", { className: "kl-sub" }, scene.sub)),
      h("div", { className: "kl-keys" }, key("kl-k-left", "time left"), key("kl-k-past", "time lived"), key("kl-k-used", "last used"), key("kl-k-over", "rotated, old key's overlap"))),
    needs,
    h("div", { className: "kl-scroll" },
      h("svg", { className: "kl-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg)),
    opts.onSelect && scene.rows.length > 0 && !opts.closeUp ? h("p", { className: "cu-hint" }, "Click a key to see it to the second.") : null,
    opts.closeUp ? renderCloseUp(h, opts.closeUp, { onClose: () => opts.onSelect?.(null) }) : null,
    scene.hidden > 0 ? h("p", { className: "kl-more" }, `${scene.hidden} more ${scene.hidden === 1 ? "key is" : "keys are"} in the list below.`) : null);
}
