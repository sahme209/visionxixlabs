/**
 * Draws the Custody thread scene (lib/releaseops/custodyThread.ts). The cockpit and the desktop app each
 * bundle their own copy of React, so this takes the caller's `createElement` as `h` and uses no hooks;
 * the two thin wrappers own the state (measured width, which step is selected).
 */
import type { CtKey, CtScene, CtStep } from "./custodyThread";
import type { CloseUp } from "../closeUp/closeUp";
import { renderCloseUp } from "../closeUp/closeUpRender";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CtH = (type: string, props: Record<string, unknown> | null, ...children: any[]) => any;

export interface CtRenderOptions {
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The close-up of the selected step; it takes the place of the one-line summary. */
  closeUp?: CloseUp | null;
}

const LINK_W = 96;
const LINK_H = 30;
const LINK_STEP = 76;
const SLOT = 30;

const onKey = (event: { key: string; preventDefault(): void }, act: () => void) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); act(); } };

/** The links drawn under the thread: up to two earlier windows, the latest seal, and the open window. */
export function chainLinks(scene: CtScene): Array<{ x: number; label: string; kind: "earlier" | "latest" | "open" }> {
  if (!scene.seal) return [{ x: scene.x1 + 8 - LINK_W, label: "next seal", kind: "open" }];
  const links: Array<{ label: string; kind: "earlier" | "latest" | "open" }> = [];
  for (let n = Math.max(1, scene.seal.sequence - 2); n < scene.seal.sequence; n += 1) links.push({ label: `#${n}`, kind: "earlier" });
  links.push({ label: `#${scene.seal.sequence}`, kind: "latest" });
  if (scene.seal.notYetSealed > 0) links.push({ label: "next seal", kind: "open" });
  const right = scene.x1 + 8;
  return links.map((l, i) => ({ ...l, x: right - LINK_W - (links.length - 1 - i) * LINK_STEP }));
}

export function renderCustodyThread(h: CtH, scene: CtScene, opts: CtRenderOptions) {
  const { threadY, chainY, x0, x1 } = scene;
  const selected = scene.steps.find((s) => s.id === opts.selectedId) ?? null;
  const pick = (id: string) => ({ role: "button", tabIndex: 0, onClick: () => opts.onSelect(id), onKeyDown: (e: { key: string; preventDefault(): void }) => onKey(e, () => opts.onSelect(id)) });
  const svg: unknown[] = [];

  svg.push(h("defs", { key: "defs" },
    h("filter", { id: "ct-glow", filterUnits: "userSpaceOnUse", x: 0, y: 0, width: scene.width, height: scene.height },
      h("feGaussianBlur", { stdDeviation: 4, result: "b" }), h("feMerge", null, h("feMergeNode", { in: "b" }), h("feMergeNode", { in: "SourceGraphic" })))));

  svg.push(h("text", { key: "e1", className: "ct-eyebrow", x: 16, y: 36 }, "WHO HELD IT"));
  svg.push(h("text", { key: "e2", className: "ct-eyebrow", x: 16, y: threadY - 34 }, "THE CHANGE"));
  svg.push(h("text", { key: "e3", className: "ct-eyebrow", x: 16, y: chainY - 26 }, "THE RECORD"));

  for (const p of scene.people) {
    svg.push(h("text", { key: `pl${p.id}`, className: "ct-lane-label", x: 16, y: p.y - 2 }, clipTo(p.label, scene.labelWidth)));
    svg.push(h("text", { key: `ps${p.id}`, className: "ct-lane-sub", x: 16, y: p.y + 15 }, clipTo(p.role, scene.labelWidth)));
    svg.push(h("line", { key: `pa${p.id}`, className: "ct-lane", x1: x0 - 24, x2: x1 + 24, y1: p.y, y2: p.y }));
  }
  if (scene.people.length === 0) svg.push(h("text", { key: "nobody", className: "ct-lane-sub", x: 16, y: 72 }, "No approval request is recorded for this release."));

  svg.push(h("text", { key: "tl", className: "ct-lane-label", x: 16, y: threadY - 2 }, "One commit"));
  svg.push(h("text", { key: "ts", className: "ct-lane-sub", x: 16, y: threadY + 15 }, "from the ask to the record"));

  // Drops first, so the thread and the keys sit on top.
  for (const k of scene.keys) svg.push(drop(h, k, threadY, selected?.id === k.stepId));

  const links = chainLinks(scene);
  const entry = links[links.length - 1];
  svg.push(h("path", { key: "turn", className: "ct-thread ct-turn", "data-open": entry.kind === "open" || scene.stoppedAtX !== null || undefined, d: `M${x1} ${threadY} C${x1 + 116} ${threadY} ${x1 + 116} ${chainY} ${entry.x + LINK_W} ${chainY}` }));
  const solidTo = scene.stoppedAtX ?? x1;
  svg.push(h("line", { key: "thread", className: "ct-thread", x1: x0, x2: solidTo, y1: threadY, y2: threadY, filter: "url(#ct-glow)" }));
  if (solidTo < x1) svg.push(h("line", { key: "ahead", className: "ct-thread ct-ahead", x1: solidTo, x2: x1, y1: threadY, y2: threadY }));

  for (const g of gateHousings(scene)) svg.push(h("rect", { key: `gh${g.id}`, className: "ct-housing", "data-tone": g.tone, x: g.x - g.w / 2, y: threadY - 15, width: g.w, height: 30, rx: 15 }));

  for (const s of scene.steps) svg.push(stepNode(h, s, scene, selected?.id === s.id, pick));
  for (const k of scene.keys) svg.push(keyBadge(h, k, threadY, selected?.id === k.stepId));
  scene.openSlots.forEach((o, i) => svg.push(h("circle", { key: `os${i}`, className: "ct-slot-open", cx: o.x, cy: threadY, r: 6 }, h("title", null, "Waiting for another approver"))));

  for (const l of links) {
    svg.push(h("rect", { key: `ln${l.label}`, className: "ct-link", "data-kind": l.kind, x: l.x, y: chainY - LINK_H / 2, width: LINK_W, height: LINK_H, rx: LINK_H / 2 }));
    svg.push(h("text", { key: `lt${l.label}`, className: "ct-link-label", "data-kind": l.kind, x: l.x + LINK_W / 2 + (l.kind === "open" && links.length > 1 ? 8 : 0), y: chainY + 4, textAnchor: "middle" }, l.label));
  }
  const seal = scene.seal;
  const noteX = links[0].x - 16;
  svg.push(h("text", { key: "cl", className: "ct-lane-label", x: 16, y: chainY - 2 }, "Audit chain"));
  svg.push(h("text", { key: "cs", className: "ct-lane-sub", x: 16, y: chainY + 15 }, "each seal locks the one before it"));
  if (seal) {
    svg.push(h("text", { key: "cn1", className: "ct-note-strong", x: noteX, y: chainY - 2, textAnchor: "end" }, `${seal.covered} ${seal.covered === 1 ? "record" : "records"} of this release sealed in #${seal.sequence}`));
    svg.push(h("text", { key: "cn2", className: "ct-note", x: noteX, y: chainY + 15, textAnchor: "end" }, `hash …${seal.hashTail} · ${seal.signed ? `signed${seal.keyId ? ` with key ${clipTo(seal.keyId, 110)}` : ""}` : "not signed"}${seal.notYetSealed > 0 ? ` · ${seal.notYetSealed} newer wait for the next seal` : ""}`));
  } else {
    svg.push(h("text", { key: "cn1", className: "ct-note-strong", x: noteX, y: chainY - 2, textAnchor: "end" }, "Not sealed yet"));
    svg.push(h("text", { key: "cn2", className: "ct-note", x: noteX, y: chainY + 15, textAnchor: "end" }, "The next audit seal will cover this release."));
  }

  const v = scene.verdict;
  const legend = h("div", { className: "ct-legend" },
    h("span", { className: "ct-legend-item" }, h("i", { className: "ct-key", "data-kind": "ok" }), "Key turned"),
    v.lockedSlots > 0 ? h("span", { className: "ct-legend-item" }, h("i", { className: "ct-key", "data-kind": "locked" }), "Locked slot: asked for it, cannot approve it") : null,
    scene.openSlots.length > 0 ? h("span", { className: "ct-legend-item" }, h("i", { className: "ct-key", "data-kind": "wait" }), "Waiting for a key") : null,
    v.selfApproved ? h("span", { className: "ct-legend-item" }, h("i", { className: "ct-key", "data-kind": "wait" }), "Approved their own request") : null,
    h("span", { className: "ct-legend-note" }, scene.hiddenPeople > 0 ? `${scene.hiddenPeople} more ${scene.hiddenPeople === 1 ? "person is" : "people are"} in the evidence pack.` : "Drawn from the same evidence pack you can download."));

  const label = `Release record: ${v.people} ${v.people === 1 ? "person" : "people"}, ${v.selfApproved ? "includes a self-approval" : v.lockedSlots > 0 ? "nobody approved their own request" : "no approval gate recorded"}, ${v.sealed ? "sealed in the audit chain" : "not sealed yet"}`;
  return h("div", { className: "ct" },
    h("div", { className: "ct-scroll" }, h("svg", { className: "ct-svg", viewBox: `0 0 ${scene.width} ${scene.height}`, width: scene.width, height: scene.height, role: "group", "aria-label": label }, ...svg)),
    opts.closeUp && selected ? renderCloseUp(h, opts.closeUp, { onClose: () => opts.onSelect(selected.id) }) : detail(h, selected, scene),
    legend);
}

function gateHousings(scene: CtScene) {
  return scene.steps.filter((s) => s.kind === "gate").map((s) => {
    const slots = scene.keys.filter((k) => k.stepId === s.id).length + scene.openSlots.filter((o) => o.stepId === s.id).length;
    return { id: s.id, x: s.x, w: Math.max(1, slots) * SLOT + 14, tone: s.tone };
  });
}

function drop(h: CtH, k: CtKey, threadY: number, lit: boolean) {
  if (k.kind === "locked") {
    return h("g", { key: `dr${k.stepId}${k.personId}`, className: "ct-drop", "data-kind": k.kind, "data-lit": lit || undefined },
      h("line", { key: "l", x1: k.x, x2: k.x, y1: k.y + 12, y2: threadY - 34 }),
      h("line", { key: "c", className: "ct-drop-cap", x1: k.x - 6, x2: k.x + 6, y1: threadY - 34, y2: threadY - 34 }));
  }
  return h("line", { key: `dr${k.stepId}${k.personId}`, className: "ct-drop", "data-kind": k.kind, "data-lit": lit || undefined, x1: k.x, x2: k.x, y1: k.y + 12, y2: threadY - (k.kind === "asked" ? 6 : 9) });
}

function keyBadge(h: CtH, k: CtKey, threadY: number, lit: boolean) {
  const g: unknown[] = [h("title", { key: "t" }, k.title)];
  g.push(h("circle", { key: "b", className: "ct-badge", cx: k.x, cy: k.y, r: 12 }));
  g.push(h("text", { key: "i", className: "ct-badge-text", x: k.x, y: k.y + 4, textAnchor: "middle" }, k.initials));
  // The slot on the thread: filled when the key turned, an empty dashed ring when it is locked out.
  if (k.kind !== "asked") g.push(h("circle", { key: "s", className: "ct-slot", cx: k.x, cy: threadY, r: 7 }));
  if (k.kind === "locked") g.push(h("line", { key: "x", className: "ct-slot-bar", x1: k.x - 3.5, x2: k.x + 3.5, y1: threadY, y2: threadY }));
  return h("g", { key: `k${k.stepId}${k.personId}`, className: "ct-keyg", "data-kind": k.kind, "data-lit": lit || undefined }, ...g);
}

function stepNode(h: CtH, s: CtStep, scene: CtScene, selected: boolean, pick: (id: string) => Record<string, unknown>) {
  const { threadY } = scene;
  const g: unknown[] = [h("title", { key: "t" }, `${s.title}${s.when ? `, ${s.when}` : ""}: ${s.lines.join(", ")}`)];
  const anchor = "middle";
  const tx = s.x;
  if (s.kind !== "gate") g.push(h("circle", { key: "d", className: "ct-step-dot", cx: s.x, cy: threadY, r: s.kind === "asked" || s.kind === "deployed" ? 6 : 5 }));
  g.push(h("text", { key: "ti", className: "ct-step-title", x: tx, y: threadY + 40, textAnchor: anchor }, s.title));
  let y = threadY + 58;
  if (s.when) { g.push(h("text", { key: "w", className: "ct-step-when", x: tx, y, textAnchor: anchor }, s.when)); y += 17; }
  s.lines.slice(0, 3).forEach((line, i) => { g.push(h("text", { key: `l${i}`, className: "ct-step-line", x: tx, y: y + i * 17, textAnchor: anchor }, clipTo(line, 150))); });
  g.push(h("rect", { key: "hit", className: "ct-hit", x: s.x - 60, y: threadY - 18, width: 120, height: 36, rx: 6 }));
  return h("g", { key: `s${s.id}`, className: "ct-pick", "data-kind": s.kind, "data-tone": s.tone, "data-selected": selected || undefined, "aria-label": `${s.title}: ${s.lines.join(", ")}`, "aria-pressed": selected, ...pick(s.id) }, ...g);
}

function detail(h: CtH, step: CtStep | null, scene: CtScene) {
  if (!step) {
    const v = scene.verdict;
    const text = v.selfApproved ? "Someone approved their own request on this release. On a team workspace the gate refuses that; a personal workspace allows it and records it."
      : v.lockedSlots > 0 ? "The person who asked for this release could not approve it: their slot at each gate stayed locked, and someone else turned the key."
        : "No approval gate is recorded for this release.";
    return h("div", { className: "ct-detail", role: "status" }, h("span", { className: "ct-detail-meta" }, text));
  }
  const keys = scene.keys.filter((k) => k.stepId === step.id);
  return h("div", { className: "ct-detail", role: "status" },
    h("span", { className: "ct-detail-state" }, h("i", { className: "ct-key", "data-kind": step.tone }), step.title),
    h("span", { className: "ct-detail-main" }, step.lines.join(" · ")),
    keys.length ? h("span", { className: "ct-detail-meta" }, keys.map((k) => k.title).join(" · ")) : null,
    step.when ? h("span", { className: "ct-detail-meta" }, step.when) : null);
}

/** Labels are drawn in SVG, which cannot wrap or ellipsize by itself. */
function clipTo(text: string, widthPx: number): string {
  const max = Math.max(8, Math.floor(widthPx / 7.2));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
