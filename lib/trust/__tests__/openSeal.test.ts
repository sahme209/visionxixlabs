import { describe, expect, it } from "vitest";
import { buildOpenSeal } from "@/lib/trust/openSeal";
import { renderOpenSeal, type OsH } from "@/lib/trust/openSealRender";
import { CONTROL_CATEGORIES, TRUST_CONTROLS, controlCounts, type TrustControl } from "@/lib/trust/controlLibrary";

const h: OsH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat().filter(Boolean) });
type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
const flat = (node: unknown): Node[] => (node && typeof node === "object" && "type" in (node as object) ? [node as Node, ...(node as Node).children.flatMap(flat)] : []);
const text = (node: Node): string => node.children.map((c) => (typeof c === "string" ? c : text(c as Node))).join("");

describe("buildOpenSeal", () => {
  it("lays one stone per control, in the library's order inside each category, going clockwise", () => {
    const scene = buildOpenSeal();
    expect(scene.stones).toHaveLength(TRUST_CONTROLS.length);
    const expected = CONTROL_CATEGORIES.flatMap((category) => TRUST_CONTROLS.filter((c) => c.category === category.id).map((c) => c.id));
    expect(scene.stones.map((s) => s.id)).toEqual(expected);
    for (let i = 1; i < scene.stones.length; i++) expect(scene.stones[i].midAngle).toBeGreaterThan(scene.stones[i - 1].midAngle);
    expect(scene.stones.at(-1)!.midAngle - scene.stones[0].midAngle).toBeLessThan(2 * Math.PI);
  });
  it("counts exactly what the control library counts and never calls an open ring closed", () => {
    const scene = buildOpenSeal();
    const counts = controlCounts();
    expect(scene.counts).toEqual(counts);
    expect(scene.headline).toBe(`${counts.in_place} of ${counts.total}`);
    expect(scene.sub).toBe(`in place · ${counts.partial} partly · ${counts.not_yet} not yet`);
    expect(scene.closed).toBe(counts.in_place === counts.total);
    expect(scene.groups.map((g) => g.inPlace).reduce((a, b) => a + b, 0)).toBe(counts.in_place);
    expect(scene.stones.filter((s) => s.halfPath !== null)).toHaveLength(counts.partial);
  });
  it("lists every gap in words, not-yet first", () => {
    const scene = buildOpenSeal();
    const notYet = TRUST_CONTROLS.filter((c) => c.status === "not_yet").map((c) => c.id);
    const partial = TRUST_CONTROLS.filter((c) => c.status === "partial").map((c) => c.id);
    expect(scene.gaps.map((g) => g.id)).toEqual([...notYet, ...partial]);
  });
  it("drops the category names and shortens the count line when compact, keeping every stone", () => {
    const scene = buildOpenSeal({ size: 280 });
    expect(scene).toMatchObject({ compact: true, sub: "in place" });
    expect(scene.stones).toHaveLength(TRUST_CONTROLS.length);
    const nodes = flat(renderOpenSeal(h, scene));
    expect(nodes.some((n) => n.props.className === "os-group")).toBe(false);
    expect(nodes.find((n) => n.type === "section")!.props["data-compact"]).toBe("true");
    expect(String(nodes.find((n) => n.type === "svg")!.props["aria-label"])).toContain("partly");
    expect(buildOpenSeal().compact).toBe(false);
  });
  it("closes only when every control is in place, and handles an empty library", () => {
    const all: TrustControl[] = TRUST_CONTROLS.map((c) => ({ ...c, status: "in_place" }));
    expect(buildOpenSeal({ controls: all })).toMatchObject({ closed: true, gaps: [] });
    expect(buildOpenSeal({ controls: [] })).toMatchObject({ closed: false, stones: [], groups: [], headline: "0 of 0" });
  });
});

describe("renderOpenSeal", () => {
  it("links each stone to its evidence, names its status in words, and states the basis", () => {
    const scene = buildOpenSeal();
    const nodes = flat(renderOpenSeal(h, scene, { reviewed: "5 Dec 2026", selectedId: "ENG-03" }));
    const stones = nodes.filter((n) => n.props.className === "os-stone");
    expect(stones.map((n) => n.props.href)).toEqual(scene.stones.map((s) => s.evidence));
    expect(stones.find((n) => n.props["data-selected"] === "true")!.props["aria-label"]).toBe("ENG-03 Signed releases with SBOM and provenance: In place");
    expect(text(nodes.find((n) => n.props.className === "os-basis")!)).toBe("Our own assessment, reviewed 5 Dec 2026. Not audited by a third party.");
    expect(text(nodes.find((n) => n.props.className === "os-selected-title")!)).toBe("Signed releases with SBOM and provenance");
    expect(nodes.filter((n) => n.props.className === "os-gap")).toHaveLength(6);
    expect(text(nodes.find((n) => n.props.className === "os-more")!)).toBe(`and ${scene.gaps.length - 6} more, all in the control list`);
    expect(String(nodes.find((n) => n.type === "svg")!.props["aria-label"])).toContain("Our own assessment, not audited by a third party.");
    const all = flat(renderOpenSeal(h, buildOpenSeal({ controls: TRUST_CONTROLS.map((c) => ({ ...c, status: "in_place" as const })) })));
    expect(all.some((n) => n.props.className === "os-legend-note")).toBe(false);
    expect(all.some((n) => n.props.className === "os-gaps")).toBe(false);
  });
});
