/**
 * Draws the Gravity scene (lib/needsYou/gravity.ts). The cockpit and the desktop app each bundle their
 * own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks; the thin
 * wrappers own the clock and what opening a row does.
 */
import { gravityWedge, type GvScene } from "./gravity";
import type { CloseUp } from "../closeUp/closeUp";
import { closeUpPick, renderCloseUp } from "../closeUp/closeUpRender";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GvH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export interface GvRenderOptions {
  /** Whose wait this is: "you" on the desktop, "a reviewer" in the cockpit. */
  centreLabel: string;
  /** Opens the exact thing behind a row. Absent: rows are plain text. */
  onOpen?: (id: string) => void;
  /** Link form of the same, for server-rendered pages. */
  hrefFor?: (id: string) => string | undefined;
  /** Follows a link from the close-up's "Open it" on pages that use `hrefFor`. */
  onNavigate?: (href: string) => void;
  maxRows?: number;
  /** The waiting thing whose close-up is open, and how to open another; without `onSelect` the picture is a still image. */
  selectedId?: string | null; onSelect?: (id: string | null) => void; closeUp?: CloseUp | null;
}

export function renderGravity(h: GvH, scene: GvScene, opts: GvRenderOptions) {
  const { cx, cy, size } = scene;
  const svg: unknown[] = [];
  scene.rings.forEach((ring, i) => {
    svg.push(h("circle", { key: `r${i}`, className: "gv-ring", "data-edge": i === 0 ? "true" : undefined, cx, cy, r: ring.r.toFixed(1) }));
    if (i > 0) svg.push(h("text", { key: `rl${i}`, className: "gv-ring-label", x: cx + 4, y: (cy - ring.r - 4).toFixed(1) }, ring.label));
  });
  for (const sector of scene.sectors) {
    if (scene.sectors.length > 1) svg.push(h("path", { key: `s${sector.id}`, className: "gv-divider", d: `M${(cx + (scene.core + 10) * Math.cos(sector.a0)).toFixed(1)} ${(cy + (scene.core + 10) * Math.sin(sector.a0)).toFixed(1)} L${(cx + (scene.radius + 8) * Math.cos(sector.a0)).toFixed(1)} ${(cy + (scene.radius + 8) * Math.sin(sector.a0)).toFixed(1)}` }));
    if (sector.count === null) svg.push(h("path", { key: `u${sector.id}`, className: "gv-unread", d: gravityWedge(scene, sector.a0 + 0.04, sector.a1 - 0.04) }));
    svg.push(h("text", { key: `l${sector.id}`, className: "gv-sector", x: sector.labelX, y: sector.labelY, textAnchor: sector.anchor }, sector.label.toUpperCase()));
    svg.push(h("text", { key: `c${sector.id}`, className: "gv-sector-count", "data-unread": sector.count === null ? "true" : undefined, x: sector.labelX, y: sector.labelY + 16, textAnchor: sector.anchor }, sector.count === null ? "Couldn't read" : String(sector.count)));
  }
  for (const dot of scene.dots) {
    svg.push(h("path", { key: `t${dot.id}`, className: "gv-trail", "data-tone": dot.tone, d: `M${dot.edgeX.toFixed(1)} ${dot.edgeY.toFixed(1)} L${dot.x.toFixed(1)} ${dot.y.toFixed(1)}` }));
  }
  const titles = new Map(scene.rows.map((row) => [row.id, row]));
  for (const dot of scene.dots) {
    const parts = [
      opts.onSelect ? h("circle", { key: "p", className: "cu-hit", cx: dot.x.toFixed(1), cy: dot.y.toFixed(1), r: 11 }) : null,
      dot.first ? h("circle", { key: "h", className: "gv-halo", "data-tone": dot.tone, cx: dot.x.toFixed(1), cy: dot.y.toFixed(1), r: 8 }) : null,
      h("circle", { key: "d", className: "gv-dot", "data-tone": dot.tone, cx: dot.x.toFixed(1), cy: dot.y.toFixed(1), r: dot.first ? 5 : 4 }),
      opts.selectedId === dot.id ? h("circle", { key: "s", className: "gv-picked", cx: dot.x.toFixed(1), cy: dot.y.toFixed(1), r: 8 }) : null,
      dot.rank <= 5 ? h("text", { key: "n", className: "gv-rank", x: (dot.x + (dot.x < cx ? -9 : 9)).toFixed(1), y: (dot.y + 4).toFixed(1), textAnchor: dot.x < cx ? "end" : "start" }, String(dot.rank)) : null,
    ];
    const row = titles.get(dot.id);
    svg.push(h("g", { key: `d${dot.id}`, ...closeUpPick(dot.id, opts.selectedId, opts.onSelect, `${row ? `${row.title}, waiting ${row.age}` : "Waiting"}. Open the close-up.`) }, ...parts));
  }
  svg.push(h("circle", { key: "core", className: "gv-core", cx, cy, r: scene.core }));
  svg.push(h("text", { key: "total", className: "gv-total", x: cx, y: cy + 2, textAnchor: "middle" }, String(scene.total)));
  svg.push(h("text", { key: "who", className: "gv-who", x: cx, y: cy + 16, textAnchor: "middle" }, opts.centreLabel));

  const max = opts.maxRows ?? 6;
  const rows = scene.rows.slice(0, max);
  const more = scene.rows.length - rows.length;
  const rowBody = (row: (typeof rows)[number]) => [
    h("span", { key: "n", className: "gv-row-rank" }, String(row.rank)),
    h("span", { key: "t", className: "gv-row-text" },
      h("span", { className: "gv-row-title" }, row.title),
      h("span", { className: "gv-row-detail" }, h("i", { className: "gv-key", "data-tone": row.tone }), row.detail ? `${row.kind} · ${row.detail}` : row.kind)),
    h("span", { key: "a", className: "gv-row-age", "data-first": row.rank === 1 ? "true" : undefined }, row.age),
  ];
  const label = `${scene.headline}.${scene.longest ? ` Longest wait ${scene.longest}.` : ""} ${scene.sectors.map((s) => `${s.label}: ${s.count === null ? "could not be read" : s.count}`).join(", ")}.`;

  return h("section", { className: "gv", "aria-label": "Needs you" },
    h("div", { className: "gv-body" },
      h("svg", { className: "gv-svg", viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: opts.onSelect ? "group" : "img", "aria-label": label }, ...svg),
      h("div", { className: "gv-side" },
        h("span", { className: "gv-eyebrow" }, "LONGEST WAITING FIRST"),
        h("p", { className: "gv-headline", role: "status" }, scene.headline),
        scene.longest ? h("p", { className: "gv-sub" }, `Longest wait ${scene.longest}. The nearer to the centre, the longer it has waited.`) : null,
        h("ol", { className: "gv-rows" }, ...rows.map((row) => {
          const href = opts.hrefFor?.(row.id);
          const inner = href ? h("a", { className: "gv-row", href }, ...rowBody(row))
            : opts.onOpen ? h("button", { type: "button", className: "gv-row", onClick: () => opts.onOpen!(row.id) }, ...rowBody(row))
            : h("div", { className: "gv-row" }, ...rowBody(row));
          return h("li", { key: row.id, "data-selected": opts.selectedId === row.id ? "true" : undefined }, inner);
        })),
        more > 0 ? h("p", { className: "gv-more" }, `and ${more} more, all newer than these`) : null,
        scene.unreadNote ? h("p", { className: "gv-unread-note" }, h("i", { className: "gv-key", "data-tone": "none" }), scene.unreadNote) : null)),
    opts.onSelect && scene.dots.length > 0 && !opts.closeUp ? h("p", { className: "cu-hint" }, "Click a dot to see that wait to the second.") : null,
    opts.closeUp ? renderCloseUp(h, opts.closeUp, {
      onClose: () => opts.onSelect?.(null),
      action: opts.onOpen || opts.hrefFor?.(opts.closeUp.id) ? { label: scene.details[opts.closeUp.id]?.action ?? "Open it", onClick: () => { const id = opts.closeUp!.id; if (opts.onOpen) opts.onOpen(id); else opts.onNavigate?.(opts.hrefFor!(id)!); } } : null,
    }) : null);
}
