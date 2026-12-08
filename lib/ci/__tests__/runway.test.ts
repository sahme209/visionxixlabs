import { describe, expect, it } from "vitest";
import { buildRunway, rwCloseUp, rwMayRerun } from "../runway";
import { renderRunway, type RwH } from "../runwayRender";
import { RW_DATA, RW_NOW } from "./runwayFixtures";

const scene = (hours = 6, data = RW_DATA) => buildRunway({ data, now: RW_NOW, width: 1100, hours, timeZone: "UTC" });

describe("Runway", () => {
  it("says what is waiting now and for how long", () => {
    const s = scene();
    expect(s.waiting).toBe(2);
    expect(s.running).toBe(2);
    expect(s.headline).toBe("2 test runs are waiting for a runner");
    expect(s.sub).toBe("The longest has waited 12 min 5 s. 12 runs in the last 6 hours.");
  });

  it("gives every runner switched on a lane, and no lane to a server that takes no tests", () => {
    const s = scene();
    expect(s.lanes.map((l) => l.name)).toEqual(["runner-ashburn-1", "runner-ashburn-2"]);
    expect(s.lanes[0]!.note).toMatch(/^6 runs · busy 1 h /);
  });

  it("draws the wait in the holding band and the run on the lane of the runner that took it", () => {
    const s = scene();
    const m = s.marks.find((x) => x.id === "job_04")!;
    expect(m.waitEnd).toBe("taken");
    expect(m.waitX1).toBeGreaterThan(m.waitX0);
    expect(m.run!.y).toBe(s.lanes[0]!.y);
    expect(m.run!.x0).toBeCloseTo(m.waitX1, 5);
    expect(m.waitY).toBeGreaterThan(s.holdY0);
    expect(m.waitY).toBeLessThan(s.holdY1);
  });

  it("keeps a run nobody took in the holding band, ended or still waiting", () => {
    const s = scene();
    expect(s.marks.find((x) => x.id === "job_05")).toMatchObject({ waitEnd: "dropped", run: null, tone: "none" });
    const waiting = s.marks.find((x) => x.id === "job_10")!;
    expect(waiting).toMatchObject({ waitEnd: "waiting", run: null, tone: "wait" });
    expect(waiting.waitX1).toBeCloseTo(s.nowX, 5);
  });

  it("does not let two waits at the same time share a row", () => {
    const s = scene();
    const a = s.marks.find((x) => x.id === "job_10")!; const b = s.marks.find((x) => x.id === "job_11")!;
    expect(a.waitY).not.toBe(b.waitY);
  });

  it("shows only the runs that touch the window", () => {
    const s = scene(1);
    expect(s.marks.map((m) => m.id)).toEqual(["job_08", "job_09", "job_10", "job_11", "job_12"]);
    expect(s.marks[0]!.clippedStart).toBe(true);
    expect(s.sub).toContain("in the last hour");
  });

  it("reports the typical and slowest pick-up when nothing waits", () => {
    const data = { ...RW_DATA, jobs: RW_DATA.jobs.filter((j) => j.status !== "queued" && j.status !== "running") };
    const s = scene(6, data);
    expect(s.headline).toBe("No test run is waiting for a runner");
    expect(s.sub).toBe("In the last 6 hours: 8 runs, a runner took a typical one after 6 s, the slowest after 4 min 22 s.");
  });

  it("has an honest empty state", () => {
    const s = scene(6, { runners: RW_DATA.runners, jobs: [] });
    expect(s.sub).toBe("No test runs in the last 6 hours.");
    expect(s.lanes.every((l) => l.note === "Idle in this window")).toBe(true);
  });

  it("opens a finished run to the second, with each step's reported time", () => {
    const s = scene();
    const c = rwCloseUp(s, "job_04", RW_NOW, "UTC")!;
    expect(c.title).toBe("acme/api · pull request #88 · passed");
    expect(c.steps.map((x) => [x.time, x.label, x.gap])).toEqual([
      ["11:42:05", "Tests asked for pull request #88", null],
      ["11:46:20", "A runner took it", "+4 min 15 s"],
      ["11:58:01", "Tests passed", "+11 min 41 s"],
    ]);
    expect(c.steps[1]!.by).toBe("runner-ashburn-1");
    const fact = (label: string) => c.facts.find((f) => f.label === label)?.value;
    expect(fact("Waited for a runner")).toBe("4 min 15 s");
    expect(fact("Ran for")).toBe("11 min 41 s");
    expect(fact("Step 3 of 4 · Unit tests")).toBe("Passed in 8 min");
    expect(fact("Result on GitHub")).toBe("Posted as v19/tests");
  });

  it("says a waiting run has no runner yet and its steps have not started", () => {
    const c = rwCloseUp(scene(), "job_10", RW_NOW, "UTC")!;
    expect(c.steps.at(-1)).toMatchObject({ label: "A runner takes it", state: "next", time: null });
    expect(c.facts.find((f) => f.label === "Waiting so far")?.value).toBe("12 min 5 s");
    expect(c.facts.find((f) => f.label === "Step 1 of 2 · Install")?.value).toBe("Not started");
  });

  it("explains a run dropped before any runner took it, and a failed step", () => {
    const dropped = rwCloseUp(scene(), "job_05", RW_NOW, "UTC")!;
    expect(dropped.steps.at(-1)).toMatchObject({ label: "Dropped before any runner took it", note: "Stopped because a newer commit was pushed.", time: "11:53:44" });
    const failed = rwCloseUp(scene(), "job_03", RW_NOW, "UTC")!;
    expect(failed.tone).toBe("bad");
    expect(failed.facts.find((f) => f.label === "Step 3 of 4 · Unit tests")?.value).toBe("Failed after 2 min 40 s");
    expect(failed.facts.find((f) => f.label === "Step 4 of 4 · Build")?.value).toBe("Did not run");
  });

  it("returns no close-up for a run it does not show", () => {
    expect(rwCloseUp(scene(), "nope", RW_NOW)).toBeNull();
  });

  it("offers to run a failed run again only where the server would agree, and only to people who may", () => {
    expect(rwMayRerun({ status: "failed", reason: null, pipelineSteps: ["Test"] })).toBe(true);
    expect(rwMayRerun({ status: "timed_out", reason: null, pipelineSteps: ["Test"] })).toBe(true);
    expect(rwMayRerun({ status: "succeeded", reason: null, pipelineSteps: ["Test"] })).toBe(false);
    expect(rwMayRerun({ status: "running", reason: null, pipelineSteps: ["Test"] })).toBe(false);
    expect(rwMayRerun({ status: "cancelled", reason: "superseded_by_newer_commit", pipelineSteps: ["Test"] })).toBe(false);
    expect(rwMayRerun({ status: "failed", reason: null, pipelineSteps: [] })).toBe(false);

    type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
    const h = ((type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children })) as unknown as RwH;
    const find = (node: unknown, cls: string): Node | null => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) { for (const c of node) { const f = find(c, cls); if (f) return f; } return null; }
      const n = node as Node;
      if (n.props?.className === cls) return n;
      return find(n.children, cls);
    };
    const s = scene();
    const failed = Object.keys(s.details).find((id) => s.details[id]!.rerun)!;
    const passed = Object.keys(s.details).find((id) => !s.details[id]!.rerun)!;
    const label = (id: string, onRerun?: (id: string) => void) =>
      find(renderRunway(h, s, { selectedId: id, onSelect: () => {}, closeUp: rwCloseUp(s, id, RW_NOW, "UTC"), onOpen: () => {}, onRerun }), "cu-act")?.children[0];
    let asked = "";
    expect(label(failed, (id) => { asked = id; })).toBe("Run tests again");
    (find(renderRunway(h, s, { selectedId: failed, onSelect: () => {}, closeUp: rwCloseUp(s, failed, RW_NOW, "UTC"), onRerun: (id) => { asked = id; } }), "cu-act")!.props.onClick as () => void)();
    expect(asked).toBe(failed);
    expect(label(failed)).toBe("Open the run");
    expect(label(passed, () => {})).toBe("Open the run");
  });
});
