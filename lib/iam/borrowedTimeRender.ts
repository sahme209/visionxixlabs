/**
 * Draws the Borrowed time scene (lib/iam/borrowedTime.ts). The cockpit and the desktop app each bundle
 * their own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks; the
 * wrappers own the clock and the width.
 */
import type { BtScene } from "./borrowedTime";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

export interface BtRenderOptions {
  /** The loan whose close-up is open, and how to open another; without `onSelect` the picture is a still image. */
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** The viewer's next step on the open loan (give it back, review it...), shown as the close-up's button. */
  action?: { label: string; onClick: () => void } | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BtH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

const n = (v: number) => v.toFixed(1);

export function renderBorrowedTime(h: BtH, scene: BtScene, opts: BtRenderOptions = {}) {
  const { railX0, railX1, nowX } = scene;
  const bottom = scene.height - 8;
  const svg: unknown[] = [];
  for (const [i, tick] of scene.ticks.entries()) {
    svg.push(h("path", { key: `g${i}`, className: "bt-grid", d: `M${n(tick.x)} 30V${n(bottom)}` }));
    svg.push(h("text", { key: `gl${i}`, className: "bt-tick", x: n(tick.x), y: 20, textAnchor: "middle" }, tick.label));
  }
  if (scene.rows.length === 0) {
    svg.push(h("path", { key: "empty", className: "bt-none", d: `M${n(railX0)} 66H${n(railX1)}` }));
    svg.push(h("text", { key: "emptyl", className: "bt-note", x: n(railX0), y: 88 }, "No loans in this stretch of time."));
  }
  for (const row of scene.rows) {
    const y = row.y;
    const k = row.id;
    svg.push(h("text", { key: `w${k}`, className: "bt-who", x: 0, y: n(y - 2) }, row.who));
    svg.push(h("text", { key: `r${k}`, className: "bt-role", "data-tone": row.breakGlass ? "bad" : undefined, x: 0, y: n(y + 14) }, row.breakGlass ? `${row.role} · break-glass` : row.role));
    const line: unknown[] = [h("title", { key: "t" }, `${row.who}: ${row.detail}`)];
    const startX = row.clippedStart ? row.x0 : row.x0 + 6;
    if (!row.clippedStart) line.push(h("circle", { key: "s", className: "bt-start", "data-tone": row.tone, cx: n(row.x0), cy: n(y), r: 4.5 }));
    if (row.kind === "pending") {
      line.push(h("path", { key: "p", className: "bt-pending", d: `M${n(startX + 2)} ${n(y)}H${n(row.x1)}` }));
    } else if (row.kind === "open" && row.xNow !== null) {
      line.push(h("path", { key: "u", className: "bt-used", "data-tone": row.tone, d: `M${n(startX)} ${n(y)}H${n(row.xNow)}` }));
      line.push(h("path", { key: "l", className: "bt-left", "data-tone": row.tone, d: `M${n(row.xNow)} ${n(y)}H${n(row.x1)}` }));
      line.push(h("circle", { key: "n", className: "bt-tip", "data-tone": row.tone, cx: n(row.xNow), cy: n(y), r: 4.5 }));
    } else if (row.kind === "ended_early" && row.xCut !== null) {
      line.push(h("path", { key: "u", className: "bt-used", "data-tone": row.tone, d: `M${n(startX)} ${n(y)}H${n(row.xCut)}` }));
      line.push(h("path", { key: "c", className: "bt-stop", "data-tone": row.tone, d: `M${n(row.xCut)} ${n(y - 6)}V${n(y + 6)}` }));
      line.push(h("path", { key: "g", className: "bt-given", d: `M${n(row.xCut + 6)} ${n(y)}H${n(row.x1)}` }));
    } else {
      line.push(h("path", { key: "u", className: "bt-used", "data-tone": row.tone, d: `M${n(startX)} ${n(y)}H${n(row.x1)}` }));
    }
    if (row.kind !== "pending") line.push(h("path", { key: "e", className: "bt-stop", "data-tone": row.tone, "data-open": row.kind === "open" ? "true" : undefined, d: `M${n(row.x1)} ${n(y - 7)}V${n(y + 7)}` }));
    line.unshift(h("rect", { key: "hit", className: "cu-hit", x: n(Math.min(startX, row.x0) - 8), y: n(y - 16), width: n(Math.max(24, row.x1 - Math.min(startX, row.x0) + 16)), height: 32, rx: 6 }));
    svg.push(h("g", { key: `l${k}`, className: "bt-loan", ...closeUpPick(row.id, opts.selectedId, opts.onSelect, `${row.who}, ${row.role}: ${row.note}. Open the close-up.`) }, ...line));
    svg.push(h("text", { key: `n${k}`, className: "bt-note", "data-tone": row.tone, "data-open": row.kind === "open" ? "true" : undefined, x: n(row.x1 + 10), y: n(y + 4) }, row.note));
  }
  if (scene.standing !== null) {
    const y = scene.standingY;
    svg.push(h("path", { key: "sd", className: "bt-divider", d: `M0 ${n(y - 26)}H${scene.width}` }));
    svg.push(h("text", { key: "sw", className: "bt-who", x: 0, y: n(y - 2) }, "Always on"));
    svg.push(h("text", { key: "sr", className: "bt-role", x: 0, y: n(y + 14) }, "Owner or Admin, no end time"));
    svg.push(h("path", { key: "sl", className: scene.standing > 0 ? "bt-standing" : "bt-none", d: `M${n(railX0)} ${n(y)}H${n(railX1)}` }));
    svg.push(h("text", { key: "sn", className: "bt-note", "data-open": scene.standing > 0 ? "true" : undefined, x: n(railX1 + 10), y: n(y + 4) }, scene.standing === 0 ? "Nobody" : scene.standing === 1 ? "1 person" : `${scene.standing} people`));
  }
  svg.push(h("path", { key: "now", className: "bt-now", d: `M${n(nowX)} 26V${n(bottom)}` }));
  svg.push(h("rect", { key: "nowp", className: "bt-now-pill", x: n(nowX - 21), y: 6, width: 42, height: 20, rx: 10 }));
  svg.push(h("text", { key: "nowl", className: "bt-now-label", x: n(nowX), y: 20, textAnchor: "middle" }, scene.nowLabel));

  const key = (cls: string, label: string) => h("span", { key: label, className: "bt-key" }, h("i", { className: cls }), label);
  return h("section", { className: "bt", "aria-label": "Borrowed time" },
    h("div", { className: "bt-head" },
      h("div", { className: "bt-titles" },
        h("span", { className: "bt-eyebrow" }, "Borrowed time"),
        h("p", { className: "bt-headline" }, scene.headline),
        h("p", { className: "bt-sub" }, scene.sub)),
      h("div", { className: "bt-keys" }, key("bt-key-left", "time left"), key("bt-key-used", "time used"), key("bt-key-given", "given back early"))),
    h("div", { className: "bt-scroll" },
      h("svg", { className: "bt-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg)),
    opts.onSelect && scene.rows.length > 0 && !opts.closeUp ? h("p", { className: "cu-hint" }, "Click a loan to see it to the second.") : null,
    opts.closeUp ? renderCloseUp(h, opts.closeUp, { onClose: () => opts.onSelect?.(null), action: opts.action ?? null }) : null,
    scene.hidden > 0 ? h("p", { className: "bt-more" }, `${scene.hidden} earlier ${scene.hidden === 1 ? "loan is" : "loans are"} in History.`) : null);
}
