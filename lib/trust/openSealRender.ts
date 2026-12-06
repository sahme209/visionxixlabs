/**
 * Draws the Open seal scene (lib/trust/openSeal.ts). Takes the caller's `createElement` as `h` and uses
 * no hooks, so a server page can draw it as is; a client wrapper may pass `selectedId` and `onSelect`
 * to show one control's detail. Each stone links to its evidence either way.
 */
import type { OsScene } from "./openSeal";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OsH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export interface OsRenderOptions {
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** The library's review date, shown beside the self-assessment note. */
  reviewed?: string;
  /** How many gaps to list in words before "and N more". */
  maxGaps?: number;
}

export function renderOpenSeal(h: OsH, scene: OsScene, opts: OsRenderOptions = {}) {
  const { cx, cy, size } = scene;
  const svg: unknown[] = [];
  for (const group of scene.compact ? [] : scene.groups) {
    svg.push(h("path", { key: `ga${group.id}`, className: "os-group-arc", d: group.arc }));
    svg.push(h("text", { key: `gl${group.id}`, className: "os-group", x: group.labelX.toFixed(1), y: group.labelY.toFixed(1), textAnchor: group.anchor }, group.label));
    svg.push(h("text", { key: `gc${group.id}`, className: "os-group-count", x: group.labelX.toFixed(1), y: (group.labelY + 15).toFixed(1), textAnchor: group.anchor }, `${group.inPlace} of ${group.total} in place`));
  }
  for (const stone of scene.stones) {
    const selected = stone.id === opts.selectedId;
    svg.push(h("a", { key: stone.id, href: stone.evidence, className: "os-stone", "data-status": stone.status, "data-selected": selected ? "true" : undefined, "aria-label": `${stone.id} ${stone.title}: ${stone.statusLabel}`,
      onMouseEnter: opts.onSelect ? () => opts.onSelect!(stone.id) : undefined, onFocus: opts.onSelect ? () => opts.onSelect!(stone.id) : undefined },
      h("title", null, `${stone.id} · ${stone.title} · ${stone.statusLabel}`),
      h("path", { className: "os-stone-edge", d: stone.path }),
      stone.halfPath ? h("path", { className: "os-stone-half", d: stone.halfPath }) : null));
  }
  svg.push(h("text", { key: "h", className: "os-headline", x: cx, y: cy - 2, textAnchor: "middle" }, scene.headline));
  svg.push(h("text", { key: "s", className: "os-sub", x: cx, y: cy + 20, textAnchor: "middle" }, scene.sub));

  const selected = scene.stones.find((s) => s.id === opts.selectedId) ?? null;
  const max = opts.maxGaps ?? 6;
  const gaps = scene.gaps.slice(0, max);
  const label = `${scene.headline} security controls in place, ${scene.counts.partial} partly, ${scene.counts.not_yet} not yet. ${scene.groups.map((g) => `${g.label}: ${g.inPlace} of ${g.total} in place`).join(". ")}. Our own assessment, not audited by a third party.`;

  return h("section", { className: "os", "data-compact": scene.compact ? "true" : undefined, "aria-label": "V19's own security controls" },
    h("svg", { className: "os-svg", viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: "group", "aria-label": label }, ...svg),
    h("div", { className: "os-side" },
      h("p", { className: "os-basis" }, `Our own assessment${opts.reviewed ? `, reviewed ${opts.reviewed}` : ""}. Not audited by a third party.`),
      selected ? h("div", { className: "os-selected", role: "status" },
        h("span", { className: "os-eyebrow" }, selected.id),
        h("span", { className: "os-selected-title" }, selected.title),
        h("span", { className: "os-selected-detail" }, h("i", { className: "os-key", "data-status": selected.status }), `${selected.statusLabel}. ${selected.detail}`)) : null,
      gaps.length ? h("div", { className: "os-gaps" },
        h("span", { className: "os-eyebrow" }, "THE GAPS, IN OUR WORDS"),
        h("ul", null, ...gaps.map((gap) => h("li", { key: gap.id },
          h("a", { href: gap.evidence, className: "os-gap" }, h("span", { className: "os-gap-id" }, gap.id), h("span", { className: "os-gap-text" }, h("b", null, gap.title), h("span", null, gap.detail)))))),
        scene.gaps.length > gaps.length ? h("p", { className: "os-more" }, `and ${scene.gaps.length - gaps.length} more, all in the control list`) : null) : null,
      h("p", { className: "os-legend" },
        h("span", null, h("i", { className: "os-key", "data-status": "in_place" }), "In place"),
        h("span", null, h("i", { className: "os-key", "data-status": "partial" }), "Partly in place"),
        h("span", null, h("i", { className: "os-key", "data-status": "not_yet" }), "Not yet"),
        scene.closed ? null : h("span", { className: "os-legend-note" }, "The ring stays open until every stone is filled."))));
}
