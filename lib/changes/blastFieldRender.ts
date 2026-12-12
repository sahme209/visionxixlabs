/**
 * Draws the Blast field scene (lib/changes/blastField.ts). The cockpit and the desktop app each bundle
 * their own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks; the two
 * thin wrappers own the state (which rollout is shown, the clock).
 */
import { bakeArc, bfOpenLabel, type BfRollout, type BfScene } from "./blastField";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BfH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export interface BfRenderOptions {
  rollouts: readonly BfRollout[];
  selectedKey: string;
  onSelect: (key: string) => void;
  /** The stage whose close-up is open, and how to open another; without `onPickStage` stages are plain text. */
  pickedStage?: string | null; onPickStage?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** Takes the viewer to that stage's own row in the list of governed changes. Adds the close-up's button. */
  onOpenStage?: (id: string) => void;
}

export function renderBlastField(h: BfH, scene: BfScene, rollout: BfRollout, opts: BfRenderOptions) {
  const { cx, cy, radius } = scene;
  const svg: unknown[] = [];
  svg.push(h("circle", { key: "edge", className: "bf-edge", cx, cy, r: radius + 6 }));
  scene.dots.forEach((d, i) => svg.push(h("circle", { key: `d${i}`, className: "bf-dot", "data-state": d.state, cx: d.x.toFixed(2), cy: d.y.toFixed(2), r: 2.3 })));
  for (const ring of scene.rings) {
    svg.push(h("circle", { key: `r${ring.id}`, className: "bf-ring", "data-state": ring.state, cx, cy, r: ring.r }));
    if (ring.progress !== null) svg.push(h("path", { key: `p${ring.id}`, className: "bf-bake", d: bakeArc(cx, cy, ring.r, ring.progress) }));
    svg.push(h("text", { key: `t${ring.id}`, className: "bf-ring-label", "data-state": ring.state, x: ring.labelX.toFixed(1), y: ring.labelY.toFixed(1) }, `${ring.percent}%`));
    if (opts.onPickStage) svg.push(h("circle", { key: `h${ring.id}`, className: "bf-ring-hit", "data-state": ring.state, cx, cy, r: ring.r, ...closeUpPick(ring.id, opts.pickedStage, opts.onPickStage, `${ring.percent}% of the fleet. Open the close-up.`) }));
  }

  const picker = opts.rollouts.length > 1
    ? h("div", { className: "bf-picker", role: "tablist", "aria-label": "Staged changes" }, ...opts.rollouts.map((r) =>
      h("button", { key: r.key, type: "button", role: "tab", "aria-selected": r.key === opts.selectedKey, className: "bf-pick", onClick: () => opts.onSelect(r.key) }, `${r.target} · ${r.environment}`)))
    : null;

  const label = `${rollout.target} in ${rollout.environment}: ${scene.headline}. ${scene.sub}`;
  return h("div", { className: "bf" },
    h("div", { className: "bf-head" },
      h("div", { className: "bf-head-text" },
        h("span", { className: "bf-eyebrow" }, "How far it has reached"),
        h("span", { className: "bf-title" }, `${rollout.kind.replaceAll("_", " ")} · ${rollout.target}`),
        h("span", { className: "bf-sub" }, `${rollout.environment} · ${rollout.summary}`)),
      picker),
    h("div", { className: "bf-body" },
      h("svg", { className: "bf-svg", viewBox: `0 0 ${scene.size} ${scene.size}`, width: scene.size, height: scene.size, role: opts.onPickStage ? "group" : "img", "aria-label": label }, ...svg),
      h("div", { className: "bf-side" },
        h("p", { className: "bf-headline", role: "status" }, h("i", { className: "bf-key", "data-state": scene.tone }), scene.headline),
        h("p", { className: "bf-note" }, scene.sub),
        h("ol", { className: "bf-stages" }, ...scene.stages.map((s) =>
          h("li", { key: s.id },
            h("div", { className: "bf-stage", "data-state": s.state, ...closeUpPick(s.id, opts.pickedStage, opts.onPickStage, `${s.title}, ${s.note}. Open the close-up.`) },
              h("i", { className: "bf-key", "data-state": s.state }),
              h("span", { className: "bf-stage-title" }, s.title),
              h("span", { className: "bf-stage-note" }, s.note),
              s.when ? h("span", { className: "bf-stage-when" }, s.when) : null)))),
        opts.onPickStage && scene.stages.length > 0 && !opts.closeUp ? h("p", { className: "cu-hint" }, "Click a stage to see it to the second.") : null)),
    opts.closeUp ? renderCloseUp(h, opts.closeUp, {
      onClose: () => opts.onPickStage?.(null),
      action: opts.onOpenStage ? { label: bfOpenLabel(scene.stages.find((x) => x.id === opts.closeUp!.id)?.state), onClick: () => opts.onOpenStage!(opts.closeUp!.id) } : null,
    }) : null,
    h("div", { className: "bf-legend" },
      scene.counts.ok > 0 ? h("span", { className: "bf-legend-item" }, h("i", { className: "bf-key", "data-state": "applied" }), "Running the change") : null,
      scene.counts.run > 0 ? h("span", { className: "bf-legend-item" }, h("i", { className: "bf-key", "data-state": "baking" }), "Newest stage, still baking") : null,
      scene.counts.pending > 0 ? h("span", { className: "bf-legend-item" }, h("i", { className: "bf-key", "data-state": "waiting" }), "Asked, not applied yet") : null,
      scene.counts.bad > 0 ? h("span", { className: "bf-legend-item" }, h("i", { className: "bf-key", "data-state": "halted" }), "Halted or rolled back") : null,
      scene.counts.none > 0 ? h("span", { className: "bf-legend-item" }, h("i", { className: "bf-key", "data-state": "none" }), "Not reached") : null,
      h("span", { className: "bf-legend-note" }, `Rule here: first stage at most ${rollout.policy.firstStageMaxPercent}%, then ${rollout.policy.bakeMinutes} min healthy before widening.`)));
}
