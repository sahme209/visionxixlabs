/**
 * Draws the Recovery scene (lib/releaseops/recovery.ts). Takes the caller's `createElement` as `h` and
 * uses no hooks, like the other pictures; the wrappers own the clock, the width and which incident is open.
 */
import type { RcScene } from "./recovery";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

export interface RcRenderOptions {
  /** The incident whose close-up is open, and how to open another; without `onSelect` the picture is a still image. */
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** Opens the incident (or its release) from its close-up, under `openLabel` ("Open its release" by default). */
  onOpen?: (id: string) => void; openLabel?: string;
  /** Given when the incident's own actions are on the page: an incident that is not closed then offers them. */
  onWork?: (id: string) => void;
  /** Given when the list of all incidents is elsewhere (desktop): the "older incidents" line offers it
   *  instead of pointing to a list below that is not there. */
  onShowAll?: () => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RcH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

const n = (v: number) => v.toFixed(1);
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function renderRecovery(h: RcH, scene: RcScene, opts: RcRenderOptions = {}) {
  const { railX0, railX1 } = scene;
  const bottom = scene.height - 8;
  const svg: unknown[] = [];
  svg.push(h("path", { key: "start", className: "rc-start-line", d: `M${n(railX0)} 26V${n(bottom)}` }));
  svg.push(h("text", { key: "startl", className: "rc-tick", x: n(railX0), y: 20, textAnchor: "middle" }, "reported"));
  for (const [i, tick] of scene.ticks.entries()) {
    svg.push(h("path", { key: `g${i}`, className: "rc-grid", d: `M${n(tick.x)} 30V${n(bottom)}` }));
    if (i > 0 || tick.x - railX0 > 40) svg.push(h("text", { key: `gl${i}`, className: "rc-tick", x: n(tick.x), y: 20, textAnchor: "middle" }, tick.label));
  }
  if (scene.typical) {
    svg.push(h("path", { key: "typ", className: "rc-typical", d: `M${n(scene.typical.x)} 34V${n(bottom)}` }));
    svg.push(h("text", { key: "typl", className: "rc-typical-label", x: n(scene.typical.x + 6), y: n(bottom) }, scene.typical.label));
  }
  if (scene.rows.length === 0) {
    svg.push(h("path", { key: "empty", className: "rc-none", d: `M${n(railX0)} 66H${n(railX1)}` }));
    svg.push(h("text", { key: "emptyl", className: "rc-note", x: n(railX0 + 8), y: 88 }, "Nothing to recover from."));
  }
  for (const row of scene.rows) {
    const y = row.y; const k = row.id;
    svg.push(h("text", { key: `w${k}`, className: "rc-who", x: 0, y: n(y - 2) }, clip(row.title, 34)));
    svg.push(h("text", { key: `r${k}`, className: "rc-role", "data-tone": row.critical && row.state !== "closed" ? "bad" : undefined, x: 0, y: n(y + 14) }, clip(row.meta, 38)));
    const parts: unknown[] = [h("title", { key: "t" }, row.label)];
    parts.push(h("rect", { key: "hit", className: "cu-hit", x: n(railX0 - 8), y: n(y - 16), width: n(Math.max(24, row.xEnd - railX0 + 16)), height: 32, rx: 6 }));
    parts.push(h("path", { key: "h", className: "rc-hurt", "data-closed": row.state === "closed" ? "true" : undefined, d: `M${n(railX0)} ${n(y)}H${n(Math.max(row.xHurt, railX0 + 2))}` }));
    if (row.xEnd - row.xHurt > 1) parts.push(h("path", { key: "a", className: "rc-after", "data-live": row.live ? "true" : undefined, d: `M${n(row.xHurt)} ${n(y)}H${n(row.xEnd)}` }));
    parts.push(h("circle", { key: "s", className: "rc-dot", cx: n(railX0), cy: n(y), r: 4.5 }));
    for (const [i, x] of row.updates.entries()) parts.push(h("circle", { key: `u${i}`, className: "rc-update", cx: n(x), cy: n(y), r: 3 }));
    if (row.state !== "hurting" && row.xEnd - row.xHurt > 1) parts.push(h("circle", { key: "m", className: "rc-mit", cx: n(row.xHurt), cy: n(y), r: 4 }));
    if (row.state === "closed") parts.push(h("path", { key: "e", className: "rc-stop", d: `M${n(row.xEnd)} ${n(y - 7)}V${n(y + 7)}` }));
    else parts.push(h("circle", { key: "tip", className: "rc-tip", "data-tone": row.tone, cx: n(row.xEnd), cy: n(y), r: 4.5 }));
    svg.push(h("g", { key: `l${k}`, className: "rc-line", ...closeUpPick(row.id, opts.selectedId, opts.onSelect, `${row.label}. Open the close-up.`) }, ...parts));
    svg.push(h("text", { key: `n${k}`, className: "rc-note", "data-tone": row.tone, x: n(Math.min(row.xEnd + 12, railX1 + 10)), y: n(y + 4) }, row.note));
  }

  const key = (cls: string, label: string) => h("span", { key: label, className: "rc-key" }, h("i", { className: cls }), label);
  const picked = opts.closeUp;
  return h("section", { className: "rc", "aria-label": "Recovery" },
    h("div", { className: "rc-head" },
      h("div", { className: "rc-titles" },
        h("span", { className: "rc-eyebrow" }, "Recovery"),
        h("p", { className: "rc-headline" }, scene.headline),
        h("p", { className: "rc-sub" }, scene.sub)),
      h("div", { className: "rc-keys" }, key("rc-key-hurt", "hurting"), key("rc-key-after", "mitigated, not closed"), key("rc-key-update", "an update"))),
    h("div", { className: "rc-scroll" },
      h("svg", { className: "rc-svg", width: scene.width, height: scene.height, viewBox: `0 0 ${scene.width} ${scene.height}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg)),
    opts.onSelect && scene.rows.length > 0 && !picked ? h("p", { className: "cu-hint" }, "Every line starts when the incident was reported. Click one to see it to the second.") : null,
    picked ? renderCloseUp(h, picked, { onClose: () => opts.onSelect?.(null), action: opts.onWork && scene.rows.find((r) => r.id === picked.id)?.state !== "closed" ? { label: "Work on this incident", onClick: () => opts.onWork?.(picked.id) } : opts.onOpen ? { label: opts.openLabel ?? "Open its release", onClick: () => opts.onOpen?.(picked.id) } : null }) : null,
    scene.hidden > 0 ? h("p", { className: "rc-more" }, opts.onShowAll
      ? [`${scene.hidden} older ${scene.hidden === 1 ? "incident is" : "incidents are"} not drawn here. `,
        h("button", { key: "all", type: "button", className: "rc-more-link", onClick: opts.onShowAll }, "Open the ticket list")]
      : `${scene.hidden} older ${scene.hidden === 1 ? "incident is" : "incidents are"} in the list below.`) : null);
}
