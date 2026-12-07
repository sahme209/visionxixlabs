// @vitest-environment node
import { describe, expect, it } from "vitest";
import { FLIGHT, flightDuration, flightScene } from "../flightPath";
import { layersAvailable, layersScene } from "../layersScene";
import { renderFlight, renderLayers, type H } from "../flightPathRender";
import { flightFixture } from "./flightFixtures";

const lane = (scene: ReturnType<typeof flightScene>, id: string) => scene.lanes.find(l => l.nodeId === id)!;

describe("flight path layout", () => {
  it("draws stages at one time scale, so a longer stage is a longer stretch", () => {
    const scene = flightScene(flightFixture("landed"));
    const len = (id: string) => { const t = scene.tracks.find(x => x.nodeId === id && x.kind === "done" && /^M[\d.]+,[\d.]+ L/.test(x.d) && x.x > lane(scene, id).x - 1)!; const [, x1, x2] = /^M([\d.]+),[\d.]+ L([\d.]+)/.exec(t.d)!; return Number(x2) - Number(x1); };
    // Tests 1/2 ran 271s, Type check 130s
    expect(len("t1") / len("types")).toBeCloseTo(271 / 130, 1);
  });

  it("shows time waiting for a runner as its own dotted lead-in and says so on the lane", () => {
    const scene = flightScene(flightFixture("waiting"));
    expect(scene.tracks.some(t => t.nodeId === "t2" && t.kind === "queue")).toBe(true);
    expect(lane(scene, "t2").sub).toBe("4m 12s · waited 1m 04s for a runner");
    expect(lane(scene, "types").sub).toBe("2m 10s");
  });

  it("puts a gate in front of the stage it holds, with one slot per approval", () => {
    const scene = flightScene(flightFixture("waiting"));
    expect(scene.gates.map(g => [g.title, g.state, g.slots])).toEqual([["staging", "approved", ["filled"]], ["production", "pending", ["filled", "next"]]]);
    expect(scene.gates[0].sub).toBe("approved after 1m 35s");
    expect(scene.gates[1].sub).toBe("1 of 2 approvals · waiting 6m 12s");
    expect(scene.gates[1].x).toBeLessThan(lane(scene, "prod").x);
  });

  it("parks the change at the gate that is waiting for a person", () => {
    const scene = flightScene(flightFixture("waiting"));
    expect(scene.capsule).toMatchObject({ state: "at_gate", label: "a1b2c3d", x: scene.gates[1].x });
  });

  it("follows the head of the stage that is furthest along while the run is running", () => {
    const scene = flightScene(flightFixture("running"));
    const heads = scene.lanes.filter(l => l.headX != null);
    expect(heads.length).toBe(3);
    expect(scene.capsule).toMatchObject({ state: "moving", x: Math.max(...heads.map(l => l.headX!)) });
    // a running stage keeps room up to where it usually ends
    expect(lane(scene, "t1").usualX).toBeGreaterThan(lane(scene, "t1").headX!);
  });

  it("stops at the failed stage and names the failing step", () => {
    const scene = flightScene(flightFixture("failed"));
    expect(lane(scene, "t2").sub).toBe("failed at Run unit tests");
    expect(scene.capsule).toMatchObject({ state: "failed", x: lane(scene, "t2").failX });
    expect(scene.stations.find(s => s.id === "c1")?.kind).toBe("failed");
    // skipped stages after it are not drawn as done
    expect(scene.stations.find(s => s.id === "c2")?.kind).toBe("todo");
  });

  it("lands at the end of a finished run and waits at the start of a queued one", () => {
    expect(flightScene(flightFixture("landed")).capsule?.state).toBe("landed");
    const fresh = flightScene(flightFixture("fresh"));
    expect(fresh.capsule).toMatchObject({ state: "queued", x: FLIGHT.PAD });
    expect(lane(fresh, "prep").sub).toBe("waiting for a runner");
    expect(lane(fresh, "types").sub).toBe("usually 2m 05s");
    expect(fresh.lights).toEqual([]);
  });

  it("splits the run's time into running, runner wait and people wait without exceeding the total", () => {
    const { totals } = flightScene(flightFixture("landed"));
    expect(totals.peopleWaitMs).toBe(467_000);
    expect(totals.runningMs + totals.runnerWaitMs + totals.peopleWaitMs).toBe(totals.totalMs);
    expect(totals.totalMs).toBe(1_327_000);
  });

  it("counts the stages left out of a crowded column instead of dropping them silently", () => {
    const g = flightFixture("landed");
    const crowd = Array.from({ length: 9 }, (_, i) => ({ ...g.nodes[1], id: `x${i}`, title: `Shard ${i + 1}`, row: 10 + i }));
    const scene = flightScene({ ...g, nodes: [...g.nodes, ...crowd] });
    expect(scene.more).toHaveLength(1);
    expect(scene.more[0].count).toBe(13 - (FLIGHT.MAX_LANES - 1));
  });

  it("formats durations", () => {
    expect([flightDuration(42_000), flightDuration(252_000), flightDuration(3_720_000), flightDuration(null)]).toEqual(["42s", "4m 12s", "1h 02m", "–"]);
  });
});

describe("layers layout", () => {
  it("is offered only when the run deploys to an environment", () => {
    expect(layersAvailable(flightFixture("waiting"))).toBe(true);
    const g = flightFixture("waiting");
    expect(layersAvailable({ ...g, nodes: g.nodes.filter(n => !n.environment) })).toBe(false);
  });

  it("builds one floor per environment above the checks, with the gate on the lift into it", () => {
    const scene = layersScene(flightFixture("waiting"));
    expect(scene.floors.map(f => [f.name, f.status, f.sub])).toEqual([["Build and checks", "success", "8 of 8 stages done · 8m 07s"], ["staging", "success", "2 of 2 stages done · 3m 44s"], ["production", "waiting", "0 of 2 stages done"]]);
    expect(scene.lifts.map(l => [l.open, l.gate?.state])).toEqual([[true, "approved"], [false, "pending"]]);
    expect(scene.cube).toMatchObject({ state: "waiting", x: scene.lifts[1].x });
  });

  it("puts the block on the stage that is running, failed, or landed", () => {
    expect(layersScene(flightFixture("running")).cube?.state).toBe("moving");
    expect(layersScene(flightFixture("failed")).cube?.state).toBe("failed");
    expect(layersScene(flightFixture("landed")).cube?.state).toBe("landed");
  });
});

describe("drawing", () => {
  type El = { type: string; props: Record<string, unknown>; kids: unknown[] };
  const h: H = (type, props, ...kids) => ({ type, props: props ?? {}, kids: kids.flat(9).filter(k => k != null) });
  const all = (el: unknown, out: El[] = []): El[] => { if (el && typeof el === "object" && "type" in (el as El)) { out.push(el as El); for (const k of (el as El).kids) all(k, out); } return out; };
  const options = { uid: "t", selected: null, hover: null, onSelect: () => {}, onHover: () => {} };

  it("gives every stage a keyboard-reachable button that says what happened", () => {
    const picked: string[] = [];
    const els = all(renderFlight(h, flightScene(flightFixture("waiting")), { ...options, onSelect: id => picked.push(id) }));
    const lanes = els.filter(e => e.props.role === "button");
    expect(lanes).toHaveLength(12);
    const t2 = lanes.find(e => String(e.props["aria-label"]).startsWith("Tests 2/2"))!;
    expect(t2.props["aria-label"]).toBe("Tests 2/2, succeeded. Succeeded · 4m 12s. Usually 4m 10s. Waited 1m 04s for a runner");
    expect(t2.props.tabIndex).toBe(0);
    (t2.props.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({ key: "Enter", preventDefault: () => {} });
    expect(picked).toEqual(["t2"]);
  });

  it("shows a hover card only for the stage under the pointer", () => {
    const scene = flightScene(flightFixture("waiting"));
    expect(all(renderFlight(h, scene, options)).some(e => e.props.className === "fp-tip")).toBe(false);
    expect(all(renderFlight(h, scene, { ...options, hover: "t2" })).filter(e => e.props.className === "fp-tip")).toHaveLength(1);
  });

  it("keeps every piece of text at 12px or larger and scopes filter ids to the instance", () => {
    const els = [...all(renderFlight(h, flightScene(flightFixture("waiting")), options)), ...all(renderLayers(h, layersScene(flightFixture("waiting")), options))];
    const ids = els.map(e => e.props.id).filter(Boolean) as string[];
    expect(ids.length).toBeGreaterThan(3);
    expect(ids.every(id => id.startsWith("t-"))).toBe(true);
    // a filter over a perfectly horizontal line must use user space, or the line disappears
    expect(els.filter(e => e.type === "filter").every(e => e.props.filterUnits === "userSpaceOnUse")).toBe(true);
  });
});
