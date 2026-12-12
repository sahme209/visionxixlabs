/**
 * Draws the Switchboard scene (lib/integrations/switchboard.ts). Takes the caller's `createElement` as
 * `h` and uses no hooks. Without options it has no handlers and can be drawn on the server; with
 * `onSelect` each plug opens its close-up (the wrapper holds which one).
 */
import type { SbScene } from "./switchboard";
import type { CloseUp } from "../closeUp/closeUp";
import { sbGoToLabel } from "./switchboard";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

export interface SbRenderOptions {
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
  /** Takes the viewer to that tool's own row, where it is connected, checked or reconnected. Adds the close-up's button. */
  onGoTo?: (provider: string) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SbH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export function renderSwitchboard(h: SbH, scene: SbScene, opts: SbRenderOptions = {}) {
  const { spineY } = scene;
  const svg: unknown[] = [];
  svg.push(h("text", { key: "lt", className: "sb-side-label", x: scene.x0, y: 16 }, "Tells V19"));
  svg.push(h("text", { key: "lb", className: "sb-side-label", x: scene.x0, y: scene.height - 8 }, "V19 acts here"));
  for (const station of scene.stations) {
    if (station.tellsTop !== null) svg.push(h("path", { key: `tu${station.id}`, className: "sb-trunk", "data-side": "tells", d: `M${station.x} ${station.tellsTop} V${spineY - 9}` }));
    if (station.actsBottom !== null) {
      svg.push(h("path", { key: `td${station.id}`, className: "sb-trunk", "data-side": "acts", d: `M${station.x} ${spineY + 9} V${station.actsBottom}` }));
      svg.push(h("path", { key: `tg${station.id}`, className: "sb-gate", d: `M${station.x - 7} ${spineY + 24} h14` }));
    }
  }
  for (const plug of scene.plugs) {
    svg.push(h("path", { key: `s${plug.key}`, className: "sb-stub", "data-side": plug.side, "data-tone": plug.tone, d: `M${plug.trunkX} ${plug.y} H${plug.x}` }));
    svg.push(h("g", { key: `p${plug.key}`, className: "sb-plug", "data-tone": plug.tone, ...closeUpPick(plug.provider, opts.selectedId, opts.onSelect, `${plug.name}: ${plug.state}. Open the close-up.`) },
      h("title", null, `${plug.name}: ${plug.state}`),
      h("rect", { className: "sb-chip", x: plug.x, y: plug.y - 14, width: plug.width, height: 28, rx: 14 }),
      h("circle", { className: "sb-dot", cx: plug.x + 14, cy: plug.y, r: 3.5 }),
      h("text", { className: "sb-name", x: plug.x + 24, y: plug.y + 4.5 }, plug.name)));
  }
  svg.push(h("path", { key: "spine", className: "sb-spine", d: `M${scene.x0} ${spineY} H${scene.x1}` }));
  for (const station of scene.stations) {
    svg.push(h("circle", { key: `n${station.id}`, className: "sb-node", cx: station.x, cy: spineY, r: 8 }));
    svg.push(h("circle", { key: `c${station.id}`, className: "sb-node-core", cx: station.x, cy: spineY, r: 2.5 }));
    svg.push(h("text", { key: `l${station.id}`, className: "sb-station", x: station.x + 16, y: spineY - 12 }, station.label));
    const hidden = station.hiddenTells + station.hiddenActs;
    const note = [hidden ? `${hidden} more plugged in` : "", station.available ? `${station.available} more can plug in here` : ""].filter(Boolean).join(" · ");
    if (note) svg.push(h("text", { key: `a${station.id}`, className: "sb-available", x: station.x + 16, y: spineY + 22 }, note));
  }
  const label = `${scene.headline}. ${scene.stations.map((s) => { const names = [...new Set(scene.plugs.filter((p) => p.trunkX === s.x).map((p) => p.name))]; return `${s.label}: ${names.length ? names.join(", ") : "nothing plugged in"}`; }).join(". ")}.`;

  return h("section", { className: "sb", "aria-label": "Where your tools plug in" },
    h("div", { className: "sb-head" },
      h("div", { className: "sb-head-text" },
        h("span", { className: "sb-eyebrow" }, "Where your tools plug in"),
        h("p", { className: "sb-headline", role: "status" }, scene.headline),
        h("p", { className: "sb-sub" }, "The line is the path every change takes. Above it a tool tells V19 things. Below it V19 does things in the tool, under your approval rules.")),
      h("div", { className: "sb-legend" },
        scene.connected > scene.attention.length ? h("span", { className: "sb-legend-item" }, h("i", { className: "sb-key", "data-tone": "ok" }), "Connected") : null,
        scene.attention.some((a) => a.tone === "attention") ? h("span", { className: "sb-legend-item" }, h("i", { className: "sb-key", "data-tone": "attention" }), "Needs a check") : null,
        scene.attention.some((a) => a.tone === "bad") ? h("span", { className: "sb-legend-item" }, h("i", { className: "sb-key", "data-tone": "bad" }), "Revoked or failed") : null)),
    h("div", { className: "sb-scroll" },
      h("svg", { className: "sb-svg", viewBox: `0 0 ${scene.width} ${scene.height}`, width: scene.width, height: scene.height, role: opts.onSelect ? "group" : "img", "aria-label": label }, ...svg)),
    scene.attention.length ? h("ul", { className: "sb-attention" }, ...scene.attention.map((a) =>
      h("li", { key: a.provider }, h("i", { className: "sb-key", "data-tone": a.tone }), h("b", null, a.name), ` ${a.state}. ${a.tone === "bad" ? "V19 is not receiving from it or acting in it until it is reconnected below." : "Open it below to check the connection."}`))) : null,
    opts.onSelect && scene.plugs.length > 0 && !opts.closeUp ? h("p", { className: "cu-hint" }, "Click a tool to see its connection to the second.") : null,
    opts.closeUp ? renderCloseUp(h, opts.closeUp, {
      onClose: () => opts.onSelect?.(null),
      action: opts.onGoTo ? { label: sbGoToLabel(scene.plugs.find((p) => p.provider === opts.closeUp!.id)?.tone ?? "ok"), onClick: () => opts.onGoTo!(opts.closeUp!.id) } : null,
    }) : null);
}
