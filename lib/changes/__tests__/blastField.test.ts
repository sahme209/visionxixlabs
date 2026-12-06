import { describe, expect, it } from "vitest";
import { bakeArc, buildBlastField, groupRollouts, refusalText } from "@/lib/changes/blastField";
import { renderBlastField, type BfH } from "@/lib/changes/blastFieldRender";
import { BF_ALL, BF_BAKING, BF_DONE, BF_HALTED, BF_NOW, BF_WAITING } from "./blastFieldFixtures";

const one = (changes: typeof BF_ALL) => groupRollouts(changes)[0];
const build = (changes: typeof BF_ALL, now = BF_NOW) => buildBlastField({ rollout: one(changes), now, formatWhen: (d) => d.toISOString().slice(0, 16), formatTime: (d) => d.toISOString().slice(11, 16) });
const h: BfH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat().filter(Boolean) });
const flat = (node: unknown): Array<{ type: string; props: Record<string, unknown>; children: unknown[] }> => (node && typeof node === "object" && "type" in (node as object) ? [node as never, ...(node as { children: unknown[] }).children.flatMap(flat)] : []);

describe("rollouts", () => {
  it("groups stages of the same content, newest activity first, and leaves out unstaged and refused-only ones", () => {
    const rollouts = groupRollouts(BF_ALL);
    expect(rollouts.map((r) => r.target)).toEqual(["ledger.schema", "checkout.new-tax-engine", "payments.retry-policy", "search.ranker-v3"]);
    expect(rollouts[1].stages.map((s) => s.id)).toEqual(["g1", "g2", "g3"]);
    expect(groupRollouts(BF_ALL, 2)).toHaveLength(2);
    expect(groupRollouts(BF_BAKING.map((c) => ({ ...c, emergency: true })))).toEqual([]);
    expect(groupRollouts(BF_BAKING.map((c) => ({ ...c, stagePolicy: null })))).toEqual([]);
  });
});

describe("blast field scene", () => {
  it("fills the share of the fleet each stage reached, newest stage in blue while it bakes", () => {
    const scene = build(BF_BAKING);
    const total = scene.dots.length;
    expect(scene.reach).toBe(25);
    expect(scene.counts.ok / total).toBeCloseTo(0.05, 2);
    expect((scene.counts.ok + scene.counts.run) / total).toBeCloseTo(0.25, 2);
    expect(scene.counts.bad + scene.counts.pending).toBe(0);
    expect(scene).toMatchObject({ headline: "Running on 25% of the fleet", sub: "Baking. It can widen at 15:42.", tone: "run" });
    expect(scene.stages.map((s) => [s.percent, s.state, s.note])).toEqual([
      [50, "refused", "refused: the first stage was too wide"],
      [5, "applied", "baked"],
      [25, "baking", "baking, can widen at 15:42"],
    ]);
    const ring = scene.rings.find((r) => r.percent === 25)!;
    expect(ring.progress).toBeCloseTo(18 / 30, 5);
    expect(ring.r).toBeCloseTo(scene.radius * 0.5, 5);
    // Every dot is inside the field.
    for (const d of scene.dots) expect(Math.hypot(d.x - scene.cx, d.y - scene.cy)).toBeLessThanOrEqual(scene.radius);
  });

  it("turns the newest stage green once its bake time is over", () => {
    const scene = build(BF_BAKING, new Date("2026-12-05T15:45:00Z"));
    expect(scene.counts.run).toBe(0);
    expect(scene).toMatchObject({ sub: "Baked. The next stage can be submitted now.", tone: "ok" });
    expect(scene.stages.at(-1)).toMatchObject({ state: "applied", note: "baked, ready to widen" });
    expect(scene.rings.every((r) => r.progress === null)).toBe(true);
  });

  it("marks a halted stage red and says it cannot widen", () => {
    const scene = build(BF_HALTED);
    expect(scene).toMatchObject({ headline: "Halted at 40%", tone: "bad", reach: 10 });
    expect(scene.counts.bad / scene.dots.length).toBeCloseTo(0.3, 2);
    expect(scene.stages.map((s) => s.note)).toEqual(["baked", "halted by its health check"]);
  });

  it("covers the whole field at 100% and shows a first stage that still waits as outlines", () => {
    const done = build(BF_DONE);
    expect(done.counts.ok).toBe(done.dots.length);
    expect(done.headline).toBe("Running everywhere");
    const waiting = build(BF_WAITING);
    expect(waiting).toMatchObject({ reach: 0, headline: "Nothing applied yet", sub: "The first stage waits for approval.", tone: "wait" });
    expect(waiting.counts.pending / waiting.dots.length).toBeCloseTo(0.1, 2);
    expect(build(BF_WAITING.map((c) => ({ ...c, status: "allowed" }))).sub).toBe("The first stage is past the gate and waits to be applied.");
  });

  it("puts a refusal in plain words", () => {
    expect(refusalText("bake_time_not_elapsed")).toBe("the stage before it had not baked long enough");
    expect(refusalText("something_new")).toBe("something new");
    expect(refusalText(null)).toBe("refused at the gate");
  });

  it("draws the bake arc from the top, clockwise", () => {
    expect(bakeArc(100, 100, 50, 0.25)).toBe("M100 50 A50 50 0 0 1 150.00 100.00");
    expect(bakeArc(100, 100, 50, 0.75)).toContain(" 0 1 1 ");
  });
});

describe("blast field drawing", () => {
  it("offers a tab per staged change only when there are several, and describes the picture", () => {
    const rollouts = groupRollouts(BF_ALL);
    const picked: string[] = [];
    const scene = buildBlastField({ rollout: rollouts[1], now: BF_NOW });
    const nodes = flat(renderBlastField(h, scene, rollouts[1], { rollouts, selectedKey: rollouts[1].key, onSelect: (k) => picked.push(k) }));
    const tabs = nodes.filter((n) => n.props.role === "tab");
    expect(tabs).toHaveLength(4);
    expect(tabs.filter((t) => t.props["aria-selected"] === true)).toHaveLength(1);
    (tabs[0].props.onClick as () => void)();
    expect(picked).toEqual([rollouts[0].key]);
    expect(String(nodes.find((n) => n.type === "svg")!.props["aria-label"])).toContain("checkout.new-tax-engine in Production: Running on 25% of the fleet.");
    expect(nodes.filter((n) => n.props.className === "bf-bake")).toHaveLength(1);
    const single = flat(renderBlastField(h, scene, rollouts[1], { rollouts: [rollouts[1]], selectedKey: rollouts[1].key, onSelect: () => {} }));
    expect(single.some((n) => n.props.role === "tab")).toBe(false);
  });
});
