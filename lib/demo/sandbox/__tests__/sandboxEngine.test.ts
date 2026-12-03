import { describe, expect, it } from "vitest";
import { hasActiveRuns, progress, restoreState, sandboxReducer, seedState, type SandboxAction, type SandboxState } from "../sandboxEngine";

const run = (s: SandboxState, ...actions: SandboxAction[]) => actions.reduce(sandboxReducer, s);
const settle = (s: SandboxState) => { let n = 0; while (hasActiveRuns(s) && n++ < 20) s = sandboxReducer(s, { type: "tick", at: 1 }); return s; };
const svc = (s: SandboxState, id = "payments-api") => s.services.find((x) => x.id === id)!;

describe("sandbox engine", () => {
  it("deploys to staging through checks, deploy and health", () => {
    const s = settle(run(seedState(), { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "staging", at: 1 }));
    expect(svc(s).deployed.staging).toEqual({ version: "v2.4.0", previous: "v2.3.0", healthy: true });
    expect(s.runs[0]).toMatchObject({ status: "succeeded", steps: { checks: "passed", deploy: "passed", health: "passed" } });
    expect(progress(s).staging).toBe(true);
  });

  it("refuses production for a version that has not passed staging", () => {
    const s = run(seedState(), { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "production", at: 1 });
    expect(s.lastRefusal).toBe("not_in_staging");
    expect(s.runs).toHaveLength(0);
  });

  it("holds production for a second person and refuses self-approval", () => {
    let s = settle(run(seedState(), { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "staging", at: 1 }));
    s = run(s, { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "production", at: 2 });
    const prod = s.runs[0]!;
    expect(prod.status).toBe("waiting_approval");
    s = run(s, { type: "approve", runId: prod.id, at: 3 });
    expect(s.lastRefusal).toBe("self_approval");
    expect(s.runs[0]!.status).toBe("waiting_approval");
    s = settle(run(s, { type: "switch_actor", actor: "priya", at: 4 }, { type: "approve", runId: prod.id, at: 5 }));
    expect(s.runs[0]).toMatchObject({ status: "succeeded", approvedBy: "priya", requestedBy: "alex" });
    expect(svc(s).deployed.production.version).toBe("v2.4.0");
    expect(progress(s)).toMatchObject({ self_approval: true, approved: true });
  });

  it("rolls back automatically when the armed health check fails, then disarms", () => {
    let s = run(seedState(), { type: "set_break_health", on: true, at: 1 }, { type: "deploy", serviceId: "checkout-web", version: "v1.9.0", env: "staging", at: 2 });
    s = settle(s);
    expect(s.runs[0]).toMatchObject({ status: "rolled_back", steps: { health: "failed" } });
    expect(svc(s, "checkout-web").deployed.staging.version).toBe("v1.8.2");
    expect(s.breakNextHealthCheck).toBe(false);
    expect(progress(s).auto_rollback).toBe(true);
  });

  it("rolls back by hand to the last good version, even while frozen, and only once", () => {
    let s = run(seedState(), { type: "set_freeze", on: true, at: 1 }, { type: "rollback", serviceId: "payments-api", env: "production", at: 2 });
    s = settle(s);
    expect(svc(s).deployed.production).toEqual({ version: "v2.2.1", previous: null, healthy: true });
    expect(progress(s).manual_rollback).toBe(true);
    s = run(s, { type: "rollback", serviceId: "payments-api", env: "production", at: 3 });
    expect(s.lastRefusal).toBe("nothing_to_roll_back");
  });

  it("refuses production deploys and approvals during a freeze", () => {
    let s = settle(run(seedState(), { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "staging", at: 1 }));
    s = run(s, { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "production", at: 2 });
    const id = s.runs[0]!.id;
    s = run(s, { type: "set_freeze", on: true, at: 3 }, { type: "switch_actor", actor: "priya", at: 4 }, { type: "approve", runId: id, at: 5 });
    expect(s.lastRefusal).toBe("production_frozen");
    s = run(s, { type: "deploy", serviceId: "checkout-web", version: "v1.8.2", env: "production", at: 6 });
    expect(s.lastRefusal).toBe("already_deployed");
    expect(progress(s).frozen).toBe(true);
  });

  it("refuses a second run while one is waiting", () => {
    let s = settle(run(seedState(), { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "staging", at: 1 }));
    s = run(s, { type: "deploy", serviceId: "payments-api", version: "v2.4.0", env: "production", at: 2 }, { type: "rollback", serviceId: "payments-api", env: "production", at: 3 });
    expect(s.lastRefusal).toBe("run_in_progress");
  });

  it("resets to the seed and restores only well-formed saved state", () => {
    const dirty = run(seedState(), { type: "set_freeze", on: true, at: 1 });
    expect(sandboxReducer(dirty, { type: "reset" })).toEqual(seedState());
    expect(restoreState(JSON.stringify(dirty)).productionFrozen).toBe(true);
    for (const bad of [null, "", "{", "[]", JSON.stringify({ actingAs: "mallory" }), JSON.stringify({ ...dirty, services: [] })]) expect(restoreState(bad)).toEqual(seedState());
  });
});
