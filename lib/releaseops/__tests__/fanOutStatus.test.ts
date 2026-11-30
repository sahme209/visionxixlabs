import { describe, expect, it } from "vitest";
import { fanOutStatus } from "../fanOutStatus";

const envs = [
  { id: "c", name: "Canary", tier: "prod", tags: ["tenant:internal", "ring:0"] },
  { id: "a", name: "St Marys", tier: "prod", tags: ["tenant:st-marys", "ring:1"] },
  { id: "b", name: "Mercy", tier: "prod", tags: ["tenant:mercy", "ring:1"] },
  { id: "x", name: "Sandbox", tier: "dev", tags: ["tenant:sandbox"] },
  { id: "z", name: "Shared", tier: "prod", tags: ["region:eu"] },
];
const ex = (id: string, environmentId: string, status: string, conclusion: string | null, t = 0) => ({ id, environmentId, status, conclusion, createdAt: new Date(1_700_000_000_000 + t) });

describe("tenant fan-out status", () => {
  it("orders rings and says which one is next", () => {
    const r = fanOutStatus({ environments: envs, selector: "tenant:*", executions: [] });
    expect(r.ok && r.status.rings.map((x) => [x.ring, x.state])).toEqual([[0, "ready"], [1, "waiting"], [null, "ready"]]);
    expect(r.ok && r.status.rings[1].environments[0]).toMatchObject({ state: "waiting", waitingFor: "previous_ring_not_deployed" });
    expect(r.ok && r.status.nextRing).toBe(0);
    expect(r.ok && r.status.matched).toBe(4);
  });
  it("opens ring 1 when ring 0 succeeded, using the deploy route's own ring gate", () => {
    const running = fanOutStatus({ environments: envs, selector: "tenant:*", executions: [ex("e1", "c", "in_progress", null)] });
    expect(running.ok && running.status.rings[1].state).toBe("waiting");
    const done = fanOutStatus({ environments: envs, selector: "tenant:*", executions: [ex("e1", "c", "completed", "success")] });
    expect(done.ok && done.status.rings.map((x) => x.state)).toEqual(["done", "ready", "ready"]);
    expect(done.ok && done.status.nextRing).toBe(1);
  });
  it("shows failures and running retries", () => {
    const r = fanOutStatus({ environments: envs, selector: "tenant:*", executions: [ex("e1", "c", "completed", "success"), ex("e2", "a", "completed", "failure", 1), ex("e3", "b", "completed", "success", 2), ex("e4", "b", "queued", null, 3)] });
    expect(r.ok && r.status.rings[1].environments.map((e) => [e.name, e.state])).toEqual([["Mercy", "running"], ["St Marys", "failed"]]);
    expect(r.ok && r.status.rings[1].state).toBe("in_progress");
    expect(r.ok && r.status.complete).toBe(false);
  });
  it("halts the next ring after a failure, as the gate does", () => {
    const more = [...envs, { id: "d", name: "Regional", tier: "prod", tags: ["tenant:regional", "ring:2"] }];
    const r = fanOutStatus({ environments: more, selector: "tenant:*", executions: [ex("e1", "c", "completed", "success"), ex("e2", "a", "completed", "failure", 1), ex("e3", "b", "completed", "success", 2)] });
    expect(r.ok && r.status.rings[2].environments[0]).toMatchObject({ state: "waiting", waitingFor: "previous_ring_failed" });
  });
  it("refuses a bad selector", () => {
    expect(fanOutStatus({ environments: envs, selector: "tenant", executions: [] })).toEqual({ ok: false, error: "selector_invalid" });
  });
});
