import { describe, expect, it } from "vitest";
import { buildGroundTruth, gtCloseUp, tetherPath } from "@/lib/changes/groundTruth";
import { renderGroundTruth, type GtH } from "@/lib/changes/groundTruthRender";
import { GT_CHANGES, GT_NOW, GT_OBSERVED, GT_WATCHES } from "./groundTruthFixtures";

const build = (over: Partial<Parameters<typeof buildGroundTruth>[0]> = {}) => buildGroundTruth({ observed: GT_OBSERVED, changes: GT_CHANGES, watches: GT_WATCHES, now: GT_NOW, width: 1200, formatDay: (d) => d.toISOString().slice(5, 10), formatWhen: (d) => d.toISOString().slice(0, 16), ...over });

describe("ground truth scene", () => {
  it("ties every explained change to the approval that explains it, and leaves the rest loose", () => {
    const scene = build();
    expect(scene.counts).toMatchObject({ tied: 14, loose: 2, reviewed: 1, refused: 3, halted: 1 });
    for (const dot of scene.dots) {
      if (dot.kind === "tied") expect(scene.rail.some((n) => n.id === dot.railId)).toBe(true);
      else expect(dot.railId).toBeNull();
    }
    // Two changes explained by the same deployment share one rail node.
    expect(scene.dots.filter((d) => d.railId === "deployment:d31")).toHaveLength(2);
    expect(scene.rail.filter((n) => n.id === "deployment:d31")).toHaveLength(1);
    // A governed change in the list is reused, not duplicated.
    expect(scene.rail.filter((n) => n.id === "governed:g88")).toHaveLength(1);
  });

  it("selects the newest change nobody has reviewed first", () => {
    expect(build().firstLooseId).toBe("o16");
    expect(build({ observed: GT_OBSERVED.filter((o) => o.explained) }).firstLooseId).toBeNull();
  });

  it("keeps time order left to right inside the drawing area", () => {
    const scene = build();
    const byId = new Map(scene.dots.map((d) => [d.id, d]));
    expect(byId.get("o1")!.x).toBeLessThan(byId.get("o14")!.x);
    for (const d of scene.dots) { expect(d.x).toBeGreaterThanOrEqual(scene.x0); expect(d.x).toBeLessThanOrEqual(scene.x1); }
    expect(scene.gateY).toBeGreaterThan(Math.max(...scene.lanes.map((l) => l.y)));
    expect(scene.railY).toBeGreaterThan(scene.gateY);
  });

  it("draws a quiet watch dotted from its last change and a never-heard watch dotted from the start", () => {
    const scene = build();
    const quiet = scene.lanes.find((l) => l.sub === "Production (westeurope)")!;
    const never = scene.lanes.find((l) => l.label === "Production (gcp europe-west1)")!;
    const fine = scene.lanes.find((l) => l.sub === "Production (us-east-1)")!;
    expect(quiet.silentFromX).toBeCloseTo(scene.dots.find((d) => d.id === "o12")!.x, 3);
    expect(never.silentFromX).toBe(scene.x0);
    expect(fine.silentFromX).toBeNull();
    expect(scene.counts.silent).toBe(2);
  });

  it("drops anything older than the window and says a refusal in plain words", () => {
    const old = { ...GT_OBSERVED[0], id: "old", occurredAt: "2026-10-01T00:00:00Z" };
    const scene = build({ observed: [...GT_OBSERVED, old] });
    expect(scene.dots.some((d) => d.id === "old")).toBe(false);
    expect(scene.rail.find((n) => n.id === "governed:g89")).toMatchObject({ state: "refused", note: "first stage too wide" });
    expect(scene.rail.find((n) => n.id === "governed:g95")).toMatchObject({ state: "halted", note: "halted at 10%" });
    expect(scene.rail.find((n) => n.id === "governed:g97")).toMatchObject({ state: "waiting" });
  });

  it("caps the lanes and reports how many sources are only in the list", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...GT_OBSERVED[0], id: `m${i}`, environment: `Env ${i}` }));
    const scene = build({ observed: many, watches: [] });
    expect(scene.lanes).toHaveLength(6);
    expect(scene.hiddenLanes).toBe(3);
  });

  it("is empty but well formed with no data", () => {
    const scene = build({ observed: [], changes: [], watches: [] });
    expect(scene.dots).toHaveLength(0);
    expect(scene.rail).toHaveLength(0);
    expect(scene.height).toBeGreaterThan(200);
  });

  it("routes a tether through the gate straight down to the rail", () => {
    expect(tetherPath({ x: 300, y: 72 }, 280, 260, 364)).toMatch(/^M300\.0 72 C.*,280\.0 260 L280\.0 364$/);
  });
});

describe("ground truth drawing", () => {
  // A tiny element factory stands in for React: the renderer must not depend on which copy it gets.
  type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
  const h: GtH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() });
  const walk = (n: unknown, out: Node[] = []): Node[] => { if (n && typeof n === "object" && "type" in (n as Node)) { out.push(n as Node); (n as Node).children.forEach((c) => walk(c, out)); } return out; };

  it("draws one pickable point per change and a tether per tied change", () => {
    const scene = build();
    const picked: string[] = [];
    const nodes = walk(renderGroundTruth(h, scene, { selectedId: scene.firstLooseId, onSelect: (id) => picked.push(id) }));
    expect(nodes.filter((n) => n.props.className === "gt-tether")).toHaveLength(14);
    const points = nodes.filter((n) => n.props.className === "gt-pick" && n.props["data-kind"]);
    expect(points).toHaveLength(17);
    for (const p of points) { expect(p.props.role).toBe("button"); expect(p.props.tabIndex).toBe(0); expect(String(p.props["aria-label"]).length).toBeGreaterThan(10); }
    (points[0].props.onClick as () => void)();
    expect(picked).toHaveLength(1);
  });

  it("offers a review only for a selected change nobody has reviewed", () => {
    const scene = build();
    const reviewOf = (selectedId: string) => walk(renderGroundTruth(h, scene, { selectedId, onSelect: () => {}, onReview: () => {} })).filter((n) => n.props.className === "gt-review");
    expect(reviewOf("o16")).toHaveLength(1);
    expect(reviewOf("o17")).toHaveLength(0);
    expect(reviewOf("o1")).toHaveLength(0);
    expect(reviewOf("governed:g89")).toHaveLength(0);
  });

  it("says when the picture holds fewer changes than the period had", () => {
    const scene = build();
    const text = (truncatedOf?: number) => walk(renderGroundTruth(h, scene, { selectedId: null, onSelect: () => {}, truncatedOf })).find((n) => n.props.className === "gt-legend-note")!.children.join("");
    expect(text(120)).toBe("Showing the newest 17 of 120 changes.");
    expect(text(17)).toBe("Select any point to read it.");
  });
});

describe("ground truth close-up", () => {
  const brief = (id: string) => { const c = gtCloseUp(build(), id, GT_NOW, "UTC"); return c && { tone: c.tone, steps: c.steps.map((s) => [s.time, s.gap, s.label, s.state]), facts: c.facts.map((f) => f.label) }; };

  it("opens a change nobody approved as what was seen, by whom, and the review still owed", () => {
    const c = gtCloseUp(build(), "o16", GT_NOW, "UTC");
    expect(c?.tone).toBe("bad");
    expect(c?.steps.map((s) => [s.time, s.label, s.state])).toEqual([["19:12:00", "Seen in Production (us-east-1)", "now"], [null, "Review still owed", "next"]]);
    expect(c?.steps[0]).toMatchObject({ by: "arn:aws:iam::412907735618:user/dana.k", note: "No V19 deployment or governed change explains it." });
    expect(c?.facts).toContainEqual({ label: "Record", value: "o16", mono: true });
  });

  it("opens a tied change with the V19 steps that explain it, in time order with exact gaps", () => {
    expect(brief("o4")?.steps).toEqual([["12:00:00", null, "Asked for in V19", "done"], ["12:14:24", "+14 min 24 s", "Applied by V19", "done"], ["14:24:00", "+2 h 9 min 36 s", "Seen in Production (us-east-1)", "done"]]);
    expect(brief("o4")?.facts).toContain("Governed change");
    // The same moments from the other end: the governed change lists the cloud changes tied to it.
    expect(brief("governed:g88")?.steps.at(-1)?.[2]).toBe("Seen in Production (us-east-1): UpdateService");
    expect(brief("deployment:d31")?.steps).toHaveLength(2);
  });

  it("a refused request is one step, and a reviewed change shows when it was reviewed", () => {
    expect(brief("governed:g89")).toMatchObject({ tone: "bad", steps: [["00:00:00", null, "Asked for in V19, refused at the gate", "done"]] });
    expect(brief("o17")?.steps.map((s) => s[2])).toEqual(["Seen in Production (us-east-1)", "Reviewed by a person"]);
    expect(gtCloseUp(build(), "nope", GT_NOW)).toBeNull();
  });

  it("draws the close-up in place of the one-line summary, with the review action on a loose change", () => {
    const scene = build();
    const h: GtH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat().filter(Boolean) });
    const flat = (node: unknown): Array<{ type: string; props: Record<string, unknown>; children: unknown[] }> => (node && typeof node === "object" && "type" in (node as object) ? [node as never, ...(node as { children: unknown[] }).children.flatMap(flat)] : []);
    let reviewed = "";
    const all = flat(renderGroundTruth(h, scene, { selectedId: "o16", onSelect: () => undefined, onReview: (id) => { reviewed = id; }, closeUp: gtCloseUp(scene, "o16", GT_NOW, "UTC"), onClose: () => undefined }));
    expect(all.some((n) => n.props.className === "cu")).toBe(true);
    expect(all.some((n) => n.props.className === "gt-detail")).toBe(false);
    (all.find((n) => n.props.className === "cu-act")?.props.onClick as () => void)();
    expect(reviewed).toBe("o16");
    const tied = flat(renderGroundTruth(h, scene, { selectedId: "o4", onSelect: () => undefined, onReview: () => undefined, closeUp: gtCloseUp(scene, "o4", GT_NOW, "UTC") }));
    expect(tied.some((n) => n.props.className === "cu-act")).toBe(false);
  });
});
