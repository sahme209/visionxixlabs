/**
 * Draws the Reservoir scene (lib/billing/reservoir.ts). The cockpit and the desktop app each bundle
 * their own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks.
 */
import { rvMoney, type RvScene } from "./reservoir";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RvH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;
const n = (v: number) => v.toFixed(1);

export function renderReservoir(h: RvH, scene: RvScene) {
  const svg: unknown[] = [];
  for (const [i, tick] of scene.yTicks.entries()) {
    svg.push(h("path", { key: `y${i}`, className: "rv-grid", d: `M${scene.x0} ${n(tick.y)}H${n(scene.x1)}` }));
    svg.push(h("text", { key: `yl${i}`, className: "rv-tick", x: scene.x0 - 8, y: n(tick.y + 4), textAnchor: "end" }, tick.label));
  }
  for (const [i, tick] of scene.xTicks.entries()) svg.push(h("text", { key: `x${i}`, className: "rv-tick", "data-today": tick.today ? "true" : undefined, x: n(tick.x), y: scene.yBase + 18, textAnchor: "middle" }, tick.label));
  svg.push(h("path", { key: "area", className: "rv-area", d: scene.area }));
  svg.push(h("path", { key: "line", className: "rv-line", d: `M${scene.line.map((p) => `${n(p.x)} ${n(p.y)}`).join("L")}` }));
  if (scene.projection) {
    const p = scene.projection;
    svg.push(h("path", { key: "proj", className: "rv-pace", d: `M${n(scene.now.x)} ${n(scene.now.y)}L${n(p.x)} ${n(p.y)}` }));
    svg.push(h("circle", { key: "pe", className: "rv-end", "data-out": p.runsOut ? "true" : undefined, cx: n(p.x), cy: n(p.y), r: 4.5 }));
    const right = p.x > scene.x1 - 150;
    svg.push(h("text", { key: "pl", className: "rv-note", x: n(right ? p.x - 10 : p.x + 10), y: n(p.y - 10), textAnchor: right ? "end" : "start" }, p.label));
  }
  svg.push(h("circle", { key: "now", className: "rv-now", cx: n(scene.now.x), cy: n(scene.now.y), r: 5 }));
  const flip = scene.now.x > scene.x1 - 130;
  svg.push(h("text", { key: "nowl", className: "rv-now-label", x: n(flip ? scene.now.x - 12 : scene.now.x + 12), y: n(Math.max(scene.yTop + 10, scene.now.y - 10)), textAnchor: flip ? "end" : "start" }, scene.nowLabel));
  svg.push(h("text", { key: "bt", className: "rv-eyebrow-svg", x: scene.x0, y: scene.barsTop - 14 }, "WHAT EACH DAY WENT ON"));
  for (const [i, bar] of scene.bars.entries()) {
    svg.push(h("g", { key: `b${i}` }, h("title", null, bar.label), ...bar.parts.map((part) => h("rect", { key: part.rank, className: "rv-part", "data-rank": part.rank, x: n(bar.x), y: n(part.y), width: n(bar.w), height: n(part.h), rx: 1.5 }))));
  }
  return h("section", { className: "rv", "aria-label": "AI allowance this month" },
    h("div", { className: "rv-head" },
      h("div", null,
        h("span", { className: "rv-eyebrow" }, "Reservoir"),
        h("p", { className: "rv-headline" }, scene.headline),
        h("p", { className: "rv-sub" }, scene.sub)),
      h("div", { className: "rv-keys" },
        h("span", { className: "rv-key" }, h("i", { className: "rv-key-line" }), "left, day by day"),
        scene.projection ? h("span", { className: "rv-key" }, h("i", { className: "rv-key-pace" }), "at the recent pace") : null)),
    h("div", { className: "rv-scroll" },
      h("svg", { className: "rv-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg)),
    scene.tasks.length > 0 ? h("ul", { className: "rv-tasks" }, ...scene.tasks.map((t) => h("li", { key: t.task }, h("i", { className: "rv-swatch", "data-rank": t.rank }), h("span", null, t.task), h("b", null, rvMoney(t.cents))))) : null,
    scene.heldCents > 0 ? h("p", { className: "rv-more" }, `${rvMoney(scene.heldCents)} more is held for requests still running, and is already taken off what is left.`) : null);
}
