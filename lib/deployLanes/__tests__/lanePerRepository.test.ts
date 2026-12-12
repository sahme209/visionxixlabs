import { describe, expect, it } from "vitest";
import { admitPipeline, admitV19Deploy, boardEnvironment, laneKey, laneStep, lanesOn, parseLaneSettings, sameLine, type LaneClaim, type LaneSettings } from "../laneKernel";
import { holdGauge, whatNeedsYou } from "../laneFocus";
import { laneModeWord } from "../lanePresentation";

const T0 = new Date("2026-12-12T12:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let n = 0;
function claim(p: Partial<LaneClaim>): LaneClaim {
  n += 1;
  return { id: p.id ?? `c${n}`, source: "pipeline", state: "waiting", repositoryFullName: "acme/api", ref: "main", runId: `run-${n}`, executionId: null, actorUserId: "u1", actorLabel: "Dana", isRollback: false, requestedAt: at(0), turnAt: null, startedAt: null, ...p };
}
const PER: LaneSettings = { mode: "one_per_repository", maxHoldMinutes: 60, needsApproval: false };

describe("one deploy at a time per repository", () => {
  it("is a lane mode that counts as on", () => {
    expect(parseLaneSettings({ mode: "one_per_repository", maxHoldMinutes: 60 })).toMatchObject({ ok: true });
    expect(lanesOn("one_per_repository")).toBe(true);
    expect(lanesOn("off")).toBe(false);
    expect(laneKey({ repositoryFullName: "Acme/API " }, "one_per_repository")).toBe("acme/api");
    expect(laneKey({ repositoryFullName: "acme/api" }, "one_at_a_time")).toBe("*");
  });

  it("keeps a separate line for each repository", () => {
    const api = claim({ id: "api", state: "active", repositoryFullName: "acme/api", startedAt: at(0) });
    const web = claim({ id: "web", runId: "w1", repositoryFullName: "acme/web" });
    expect(sameLine([api, web], "one_per_repository", "ACME/web").map((c) => c.id)).toEqual(["web"]);
    expect(admitPipeline([api], PER, { runKey: "w1", repositoryFullName: "acme/web", isRollback: false })).toMatchObject({ kind: "go" });
    expect(admitPipeline([api], PER, { runKey: "a2", repositoryFullName: "acme/api", isRollback: false })).toMatchObject({ kind: "wait", position: 1 });
    expect(admitV19Deploy([api], PER, { userId: "u2", repositoryFullName: "acme/web", isRollback: false })).toMatchObject({ kind: "go" });
    expect(admitV19Deploy([api], PER, { userId: "u2", repositoryFullName: "acme/api", isRollback: false })).toMatchObject({ kind: "wait" });
  });

  it("gives the next turn in each repository's own line", () => {
    const apiNext = claim({ id: "api2", repositoryFullName: "acme/api", requestedAt: at(1) });
    const webNext = claim({ id: "web2", repositoryFullName: "acme/web", requestedAt: at(2) });
    const actions = laneStep([apiNext, webNext], PER, at(3));
    const turned = actions.filter((a) => a.kind === "turn").map((a) => (a as { claimId: string }).claimId).sort();
    expect(turned).toEqual(["api2", "web2"]);
  });

  it("shows every holder, positions per repository and overlap only in one repository", () => {
    const claims = [
      claim({ id: "h1", state: "active", repositoryFullName: "acme/api", startedAt: at(0), actorLabel: "Dana" }),
      claim({ id: "h2", state: "active", repositoryFullName: "acme/web", startedAt: at(0), actorLabel: "Lee" }),
      claim({ id: "q1", repositoryFullName: "acme/web", requestedAt: at(1), actorUserId: "me" }),
      claim({ id: "q2", repositoryFullName: "acme/api", requestedAt: at(2) }),
    ];
    const env = boardEnvironment({ environmentId: "e1", name: "Production", slug: "production", tier: "production", settings: PER, claims, running: [], viewerUserId: "me", now: at(50) });
    expect(env.holders.map((h) => h.claimId)).toEqual(["h1", "h2"]);
    expect(env.queue.map((q) => [q.claimId, q.position])).toEqual([["q1", 1], ["q2", 1]]);
    expect(env.overlap).toBe(false);
    expect(env.sentence).toContain("2 repositories are deploying");
    expect(env.sentence).toContain("You're 1st in line for acme/web");
    const board = { environments: [{ ...env, running: [] }], canManage: true };
    expect(whatNeedsYou(board).filter((i) => i.kind === "near_limit")).toHaveLength(2);
    expect(holdGauge(env)?.fraction).toBeCloseTo(50 / 60);
    expect(laneModeWord(env)).toBe("One at a time per repository · longest hold 1 h");

    const running = [
      { executionId: "x1", repositoryFullName: "acme/api", ref: null, actorLabel: "Dana", actorUserId: null, startedAt: at(0) },
      { executionId: "x2", repositoryFullName: "acme/web", ref: null, actorLabel: "Lee", actorUserId: null, startedAt: at(0) },
    ];
    expect(boardEnvironment({ environmentId: "e1", name: "Production", slug: "production", tier: "production", settings: PER, claims: [], running, viewerUserId: null, now: at(5) }).overlap).toBe(false);
    expect(boardEnvironment({ environmentId: "e1", name: "Production", slug: "production", tier: "production", settings: PER, claims: [], running: [...running, { ...running[0], executionId: "x3" }], viewerUserId: null, now: at(5) }).overlap).toBe(true);
    expect(boardEnvironment({ environmentId: "e1", name: "Production", slug: "production", tier: "production", settings: { ...PER, mode: "off" }, claims: [], running, viewerUserId: null, now: at(5) }).overlap).toBe(true);
  });
});
