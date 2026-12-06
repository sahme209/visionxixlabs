/**
 * Draws a close-up (lib/closeUp/closeUp.ts) under the picture it belongs to. The cockpit and the desktop
 * app each bundle their own copy of React, so this takes the caller's `createElement` as `h` and uses no
 * hooks; the picture's wrapper owns which mark is open.
 */
import type { CloseUp } from "./closeUp";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CloseUpH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export interface CloseUpRenderOptions {
  onClose?: () => void;
  /** One thing to do about what is open, such as reviewing a change nobody approved. */
  action?: { label: string; onClick: () => void } | null;
}

const STATE_WORD: Record<string, string> = { done: "", now: "Now", next: "Next", missing: "No time recorded" };

export function renderCloseUp(h: CloseUpH, closeUp: CloseUp, opts: CloseUpRenderOptions = {}) {
  return h("div", { className: "cu", "data-tone": closeUp.tone, role: "region", "aria-label": `Close-up: ${closeUp.title}` },
    h("div", { className: "cu-head" },
      h("div", { className: "cu-titles" },
        h("span", { className: "cu-eyebrow" }, closeUp.kicker ? `Close-up · ${closeUp.kicker}` : "Close-up"),
        h("p", { className: "cu-title" }, closeUp.title),
        closeUp.span ? h("p", { className: "cu-span" }, closeUp.span) : null),
      h("div", { className: "cu-actions" },
        opts.action ? h("button", { type: "button", className: "cu-act", onClick: opts.action.onClick }, opts.action.label) : null,
        opts.onClose ? h("button", { type: "button", className: "cu-close", "aria-label": "Close the close-up", onClick: opts.onClose }, "Close") : null)),
    h("div", { className: "cu-body" },
      closeUp.steps.length > 0 ? h("ol", { className: "cu-steps", "aria-label": "What happened, step by step" }, ...closeUp.steps.map((step, i) =>
        h("li", { key: i, className: "cu-step", "data-state": step.state, "data-tone": step.tone },
          h("span", { className: "cu-when" },
            step.day ? h("span", { className: "cu-day" }, step.day) : null,
            h("time", { className: "cu-time", dateTime: step.at ?? undefined }, step.time ?? "··:··:··"),
            step.gap ? h("span", { className: "cu-gap" }, step.gap) : null),
          h("span", { className: "cu-mark", "aria-hidden": "true" }),
          h("span", { className: "cu-what" },
            h("span", { className: "cu-label" }, step.label, STATE_WORD[step.state] ? h("span", { className: "cu-state" }, STATE_WORD[step.state]) : null),
            step.by ? h("span", { className: "cu-by" }, step.by) : null,
            step.note ? h("span", { className: "cu-note" }, step.note) : null)))) : null,
      closeUp.facts.length > 0 ? h("dl", { className: "cu-facts" }, ...closeUp.facts.flatMap((fact, i) => [
        h("dt", { key: `t${i}` }, fact.label),
        h("dd", { key: `d${i}`, "data-mono": fact.mono ? "true" : undefined }, fact.value),
      ])) : null));
}

/** Props that turn an SVG group or an element into a mark that opens its close-up with a click, Enter or Space. */
export function closeUpPick(id: string, selectedId: string | null | undefined, onSelect: ((id: string | null) => void) | undefined, label: string): Record<string, unknown> {
  if (!onSelect) return {};
  const toggle = () => onSelect(selectedId === id ? null : id);
  return {
    role: "button", tabIndex: 0, "aria-label": label, "aria-pressed": selectedId === id, "data-pick": "true", "data-selected": selectedId === id ? "true" : undefined,
    onClick: toggle,
    onKeyDown: (e: { key: string; preventDefault(): void }) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } else if (e.key === "Escape" && selectedId === id) onSelect(null); },
  };
}
