import { describe, expect, it, vi } from "vitest";
import { decideRingGate, previousRingNumber, readRingGate, ringOf, type ExecutionRow } from "../ringGate";

const t0 = new Date("2026-11-28T10:00:00Z");
const ex = (environmentId: string, status: string, conclusion: string | null, minutes = 0): ExecutionRow => ({ environmentId, status, conclusion, createdAt: new Date(t0.getTime() + minutes * 60_000) });
const ok = (id: string, m = 0) => ex(id, "completed", "success", m);
const bad = (id: string, m = 0) => ex(id, "completed", "failure", m);
const running = (id: string, m = 0) => ex(id, "in_progress", null, m);
const decide = (tags: string[], previousRing: string[], executions: ExecutionRow[], sameRing: Array<{ id: string; tags?: string[] }> = [{ id: "me", tags }]) =>
  decideRingGate({ environmentId: "me", tags, previousRing: previousRing.map((id) => ({ id })), sameRing, executions });

describe("rolling rollout across rings", () => {
  it("starts a fleet at its lowest ring and skips ring numbers that have no environments", () => {
    const fleet = [{ tags: ["tenant:acme", "ring:1"] }, { tags: ["tenant:globex", "ring:2"] }, { tags: ["tenant:initech", "ring:4"] }, { tags: [] }];
    expect(previousRingNumber(1, fleet)).toBeNull();
    expect(previousRingNumber(2, fleet)).toBe(1);
    expect(previousRingNumber(4, fleet)).toBe(2);
    // Ring 1 is the first ring here: it was waiting forever for a ring 0 that never existed.
    expect(decideRingGate({ environmentId: "me", tags: ["ring:1"], previousRing: [], previousRingNumber: null, sameRing: [{ id: "me", tags: ["ring:1"] }], executions: [] })).toEqual({ ok: true, ring: 1 });
    expect(decideRingGate({ environmentId: "me", tags: ["ring:4"], previousRing: [{ id: "g" }], previousRingNumber: 2, sameRing: [{ id: "me", tags: ["ring:4"] }], executions: [] })).toMatchObject({ ok: false, previousRing: 2, reason: "previous_ring_not_deployed", detail: "0 of 1 ring 2 environment run this commit" });
  });
  it("parses ring tags", () => { expect(ringOf(["tenant:x", "ring:2"])).toBe(2); expect(ringOf(["ring:x"])).toBeNull(); expect(ringOf([])).toBeNull(); });
  it("does not gate untagged environments or ring 0", () => {
    expect(decide([], [], [])).toEqual({ ok: true, ring: null });
    expect(decide(["ring:0"], [], [])).toEqual({ ok: true, ring: 0 });
  });
  it("by default waits for one successful deployment of the commit in the previous ring", () => {
    expect(decide(["ring:1"], ["a", "b"], [])).toMatchObject({ ok: false, reason: "previous_ring_not_deployed" });
    expect(decide(["ring:1"], ["a", "b"], [ok("a")])).toEqual({ ok: true, ring: 1 });
    expect(decide(["ring:2"], [], [])).toMatchObject({ ok: false, reason: "no_previous_ring_environment" });
  });
  it("with rollout:all, waits for every previous-ring environment", () => {
    expect(decide(["ring:1", "rollout:all"], ["a", "b"], [ok("a"), running("b")])).toMatchObject({ ok: false, reason: "previous_ring_not_deployed", detail: expect.stringContaining("1 of 2") });
    expect(decide(["ring:1", "rollout:all"], ["a", "b"], [ok("a"), ok("b")])).toEqual({ ok: true, ring: 1 });
  });
  it("halts when the latest deployment of the commit failed anywhere in the previous ring, until it is fixed", () => {
    expect(decide(["ring:1"], ["a", "b"], [ok("a"), bad("b")])).toMatchObject({ ok: false, reason: "previous_ring_failed" });
    expect(decide(["ring:1"], ["a", "b"], [ok("a"), bad("b", 0), ok("b", 5)])).toEqual({ ok: true, ring: 1 });
  });
  it("limits how many environments in a ring deploy the commit at once (batch:K, smallest wins)", () => {
    const ring = [{ id: "me", tags: ["ring:0", "batch:2"] }, { id: "x", tags: ["ring:0"] }, { id: "y", tags: ["ring:0", "batch:3"] }];
    expect(decide(["ring:0", "batch:2"], [], [running("x"), running("y")], ring)).toMatchObject({ ok: false, reason: "ring_batch_full", detail: expect.stringContaining("2 of at most 2") });
    expect(decide(["ring:0", "batch:2"], [], [running("x"), ok("y")], ring)).toEqual({ ok: true, ring: 0 });
  });
});

describe("ring gate reads", () => {
  const repo = (tags: string[] | null, envs: Array<{ id: string; tags: string[] }>, rows: ExecutionRow[]) => ({
    environment: { findFirst: vi.fn(async () => (tags ? { tags } : null)), findMany: vi.fn(async () => envs) },
    deploymentExecution: { findMany: vi.fn(async () => rows) },
  });
  const input = { organizationId: "o", environmentId: "me", repositoryFullName: "acme/app", commitSha: "abc" };
  it("reads every environment once, parses rings like fan-out does, and reads the repository's executions", async () => {
    const r = repo(["ring:1"], [{ id: "a", tags: ["ring:00"] }, { id: "me", tags: ["ring:1"] }, { id: "z", tags: ["ring:2"] }], [{ ...ok("a"), sourceCommitSha: "abc" }]);
    expect(await readRingGate(r, input)).toEqual({ ok: true, ring: 1 });
    expect(r.deploymentExecution.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", environmentId: { in: ["a", "me"] }, repositoryFullName: "acme/app" } }));
  });
  it("leaves archived tenants out of ring membership, as fan-out does (customer DP08d)", async () => {
    const r = { ...repo(["ring:1"], [{ id: "a", tags: ["tenant:acme", "ring:0"] }, { id: "old", tags: ["tenant:retired", "ring:0"] }, { id: "me", tags: ["ring:1"] }], []), tenant: { findMany: vi.fn(async () => [{ slug: "retired" }]) } };
    const gate = await readRingGate(r, input);
    expect(gate).toMatchObject({ ok: false, reason: "previous_ring_not_deployed", detail: "0 of 1 ring 0 environment run this commit" });
    expect(r.deploymentExecution.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ environmentId: { in: ["a", "me"] } }) }));
  });
  it("names the previous-ring environments that don't run the commit yet", () => {
    const g = decideRingGate({ environmentId: "me", tags: ["ring:1"], previousRing: [{ id: "a", name: "Canary" }, { id: "b", name: "Staging" }], sameRing: [{ id: "me", tags: ["ring:1"] }], executions: [] });
    expect(g).toMatchObject({ ok: false, detail: "0 of 2 ring 0 environments run this commit (waiting on Canary, Staging)" });
  });
  it("fails closed when reads fail", async () => {
    const r = repo(["ring:1"], [], []); r.environment.findMany.mockRejectedValueOnce(new Error("down"));
    expect(await readRingGate(r, input)).toBe("unavailable");
  });
});

describe("customer round 16: rings follow what each environment runs now", () => {
  const at = (id: string, commit: string, conclusion: string | null, m: number, status = "completed") => ({ environmentId: id, status, conclusion, createdAt: new Date(t0.getTime() + m * 60_000), sourceCommitSha: commit });
  const gate = (executions: ExecutionRow[]) => decideRingGate({ environmentId: "me", tags: ["ring:1"], previousRing: [{ id: "a" }], sameRing: [{ id: "me", tags: ["ring:1"] }], executions, commitSha: "new" });
  it("halts ring 1 when ring 0 was rolled back from the commit", () => {
    expect(gate([at("a", "new", "success", 0)])).toEqual({ ok: true, ring: 1 });
    expect(gate([at("a", "new", "success", 0), at("a", "old", "success", 5)])).toMatchObject({ ok: false, reason: "previous_ring_rolled_back" });
  });
  it("opens again once ring 0 runs the commit again", () => {
    expect(gate([at("a", "new", "success", 0), at("a", "old", "success", 5), at("a", "new", "success", 9)])).toEqual({ ok: true, ring: 1 });
  });
  it("a failed later deploy of another commit doesn't change what runs", () => {
    expect(gate([at("a", "new", "success", 0), at("a", "other", "failure", 5)])).toEqual({ ok: true, ring: 1 });
  });
  it("uses the highest of several ring tags", () => { expect(ringOf(["ring:1", "ring:3"])).toBe(3); expect(ringOf(["ring:00"])).toBe(0); });
});
