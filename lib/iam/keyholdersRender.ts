/**
 * Draws the Keyholders scene (lib/iam/keyholders.ts). The cockpit and the desktop app each bundle their
 * own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks; the wrappers
 * own the clock, the width, which dot is open and where each next step goes.
 */
import type { KhNeed, KhNeedKind, KhScene } from "./keyholders";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type KhH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

/** Where a need's next step goes: a link, a button, or nothing (the step isn't possible here). */
export type KhAction = { href: string } | { onClick: () => void } | null;

export interface KhRenderOptions {
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  actionFor?: (kind: KhNeedKind) => KhAction;
}

const n = (v: number) => v.toFixed(1);

/** Only the most urgent step is a filled button, so the eye lands on it first; the rest are quieter. */
function needAction(h: KhH, need: KhNeed, action: KhAction, first: boolean) {
  if (!action) return null;
  const className = first ? "kh-act" : "kh-act kh-act-quiet";
  if ("href" in action) return h("a", { className, href: action.href }, need.action);
  return h("button", { type: "button", className, onClick: action.onClick }, need.action);
}

export function renderKeyholders(h: KhH, scene: KhScene, opts: KhRenderOptions = {}) {
  const { cx, cy, size } = scene;
  const svg: unknown[] = [];
  svg.push(h("circle", { key: "core", className: "kh-core", cx: n(cx), cy: n(cy), r: 3 }));
  for (const ring of scene.rings) {
    svg.push(h("circle", { key: `r${ring.id}`, className: "kh-ring", "data-empty": ring.people === 0 ? "true" : undefined, cx: n(cx), cy: n(cy), r: n(ring.r) }));
    svg.push(h("text", { key: `rl${ring.id}`, className: "kh-ring-label", x: n(cx), y: n(cy - ring.r + 4), textAnchor: "middle" }, ring.label));
  }
  const selected = opts.selectedId ?? null;
  for (const dot of scene.dots) {
    const parts: unknown[] = [h("title", { key: "t" }, dot.title)];
    parts.push(h("circle", { key: "hit", className: "cu-hit", cx: n(dot.x), cy: n(dot.y), r: n(dot.r + 7) }));
    if (dot.self) parts.push(h("circle", { key: "me", className: "kh-self", cx: n(dot.x), cy: n(dot.y), r: n(dot.r + 3.5) }));
    parts.push(h("circle", { key: "d", className: "kh-dot", "data-tone": dot.tone, "data-state": dot.activity, cx: n(dot.x), cy: n(dot.y), r: n(dot.r) }));
    svg.push(h("g", { key: `d${dot.id}`, className: "kh-person", ...closeUpPick(dot.id, selected, opts.onSelect, `${dot.title}. Open the close-up.`) }, ...parts));
  }
  for (const o of scene.overflow) svg.push(h("text", { key: `o${o.ring}`, className: "kh-more", x: n(o.x), y: n(o.y + 4), textAnchor: "middle" }, o.label));

  const needs = scene.needs.length === 0
    ? h("p", { className: "kh-calm" }, "Nothing needs you. Everyone who holds a key has used it recently.")
    : h("ol", { className: "kh-needs", "aria-label": "Needs you, most urgent first" }, ...scene.needs.map((need, i) =>
      h("li", { key: need.kind, className: "kh-need", "data-tone": need.tone },
        h("span", { className: "kh-need-mark", "aria-hidden": "true" }),
        h("span", { className: "kh-need-body" },
          h("span", { className: "kh-need-title" }, need.title),
          h("span", { className: "kh-need-detail" }, need.detail),
          needAction(h, need, opts.actionFor ? opts.actionFor(need.kind) : null, i === 0)))));

  const key = (cls: string, label: string) => h("span", { key: label, className: "kh-key" }, h("i", { className: cls }), label);
  return h("section", { className: "kh", "aria-label": "Keyholders" },
    h("div", { className: "kh-head" },
      h("div", { className: "kh-titles" },
        h("span", { className: "kh-eyebrow" }, "Who holds the keys"),
        h("p", { className: "kh-headline" }, scene.headline),
        h("p", { className: "kh-sub" }, scene.sub)),
      h("div", { className: "kh-keys" }, key("kh-key-ok", "used it lately"), key("kh-key-bad", "not seen in 90+ days"), key("kh-key-none", "nothing recorded yet"), key("kh-key-wait", "invited"))),
    h("div", { className: "kh-body" },
      h("svg", { className: "kh-svg", width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: opts.onSelect ? "group" : "img", "aria-label": `${scene.headline}. ${scene.sub}` }, ...svg),
      h("div", { className: "kh-side" }, h("p", { className: "kh-side-title" }, scene.needs.length ? "Needs you" : "All clear"), needs)),
    opts.onSelect && scene.dots.length > 0 && !opts.closeUp ? h("p", { className: "cu-hint" }, "Click a dot to see that person and their last activity, to the second.") : null,
    opts.closeUp ? renderCloseUp(h, opts.closeUp, { onClose: () => opts.onSelect?.(null) }) : null);
}
