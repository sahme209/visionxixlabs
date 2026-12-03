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
  it("shows failures, and a running retry keeps a deployed environment deployed", () => {
    const r = fanOutStatus({ environments: envs, selector: "tenant:*", executions: [ex("e1", "c", "completed", "success"), ex("e2", "a", "completed", "failure", 1), ex("e3", "b", "completed", "success", 2), ex("e4", "b", "queued", null, 3)] });
    expect(r.ok && r.status.rings[1].environments.map((e) => [e.name, e.state])).toEqual([["Mercy", "deployed"], ["St Marys", "failed"]]);
    expect(r.ok && r.status.rings[1].state).toBe("in_progress");
    expect(r.ok && r.status.complete).toBe(false);
  });
  it("halts the next ring after a failure, as the gate does", () => {
    const more = [...envs, { id: "d", name: "Regional", tier: "prod", tags: ["tenant:regional", "ring:2"] }];
    const r = fanOutStatus({ environments: more, selector: "tenant:*", executions: [ex("e1", "c", "completed", "success"), ex("e2", "a", "completed", "failure", 1), ex("e3", "b", "completed", "success", 2)] });
    expect(r.ok && r.status.rings[2].environments[0]).toMatchObject({ state: "waiting", waitingFor: "previous_ring_failed" });
  });
  it("keeps a later ring waiting while an earlier ring still has a deployment running", () => {
    const more = [...envs, { id: "d", name: "Regional", tier: "prod", tags: ["tenant:regional", "ring:2"] }];
    const r = fanOutStatus({ environments: more, selector: "tenant:*", executions: [ex("e1", "c", "completed", "success"), ex("e2", "a", "completed", "success", 1), ex("e3", "b", "in_progress", null, 2)] });
    expect(r.ok && r.status.rings[2].environments[0]).toMatchObject({ state: "waiting", waitingFor: "previous_ring_not_deployed" });
  });
  it("refuses a bad selector", () => {
    expect(fanOutStatus({ environments: envs, selector: "tenant", executions: [] })).toEqual({ ok: false, error: "selector_invalid" });
  });
});

describe("customer round 16: fan-out agrees with the deploy route", () => {
  const at = (id: string, environmentId: string, commit: string, m: number) => ({ id, environmentId, status: "completed", conclusion: "success", createdAt: new Date(1_700_000_000_000 + m), sourceCommitSha: commit });
  it("shows a rolled-back ring and halts the next one", () => {
    const r = fanOutStatus({ environments: envs, selector: "tenant:*", executions: [at("e1", "c", "new", 0), at("e2", "c", "old", 5)], commitSha: "new" });
    expect(r.ok && r.status.rings[0].environments[0].state).toBe("rolled_back");
    expect(r.ok && r.status.rings[1].environments[0]).toMatchObject({ state: "waiting", waitingFor: "previous_ring_rolled_back" });
  });
  it("shows frozen environments as waiting, not ready", () => {
    const t = Date.now();
    const frozen = envs.map((e) => (e.id === "c" ? { ...e, changeWindowRuleJson: { freezes: [{ startUtc: new Date(t - 60_000).toISOString(), endUtc: new Date(t + 3_600_000).toISOString(), reason: "x" }] } } : e));
    const r = fanOutStatus({ environments: frozen, selector: "tenant:*", executions: [], commitSha: "new" });
    expect(r.ok && r.status.rings[0].environments[0]).toMatchObject({ state: "waiting", waitingFor: "deployment_freeze_active" });
  });
  it("parses rings the same way as the gate (ring:00 is ring 0)", () => {
    const odd = [{ id: "c", name: "Canary", tier: "prod", tags: ["tenant:a", "ring:00"] }, { id: "a", name: "Mercy", tier: "prod", tags: ["tenant:b", "ring:1"] }];
    const r = fanOutStatus({ environments: odd, selector: "tenant:*", executions: [at("e1", "c", "new", 0)], commitSha: "new" });
    expect(r.ok && r.status.rings.map((x) => [x.ring, x.state])).toEqual([[0, "done"], [1, "ready"]]);
  });
});
