import { describe, expect, it } from "vitest";
import { admitPipeline, busyMessage, holdDeadline, holderSentence, laneStep, parsePipelineLaneRequest, type LaneClaim, type LaneSettings } from "../laneKernel";
import { entrySource } from "../lanePresentation";

const T0 = new Date("2026-12-12T12:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let n = 0;
function claim(p: Partial<LaneClaim>): LaneClaim {
  n += 1;
  return { id: p.id ?? `c${n}`, source: "pipeline", state: "waiting", repositoryFullName: "acme/api", ref: "main", runId: `run-${n}`, executionId: null, actorUserId: "u1", actorLabel: "Dana", isRollback: false, requestedAt: at(0), turnAt: null, startedAt: null, ...p };
}
const ON: LaneSettings = { mode: "one_at_a_time", maxHoldMinutes: 60, needsApproval: false };

describe("admitPipeline", () => {
  it("lets a run go when the lane is off or free", () => {
    expect(admitPipeline([], { mode: "off" }, { runKey: "r1", repositoryFullName: "acme/web", isRollback: false })).toEqual({ kind: "go", reuseClaimId: null, alreadyHolding: false });
    expect(admitPipeline([], ON, { runKey: "r1", repositoryFullName: "acme/web", isRollback: false })).toEqual({ kind: "go", reuseClaimId: null, alreadyHolding: false });
  });

  it("puts a run behind the holder and keeps its place when it asks again", () => {
    const holder = claim({ id: "h", source: "v19_deploy", runId: null, state: "active", startedAt: at(0) });
    const first = admitPipeline([holder], ON, { runKey: "r1", repositoryFullName: "acme/web", isRollback: false });
    expect(first).toMatchObject({ kind: "wait", joinClaimId: null, position: 1, ahead: 1 });
    const mine = claim({ id: "mine", runId: "r1", requestedAt: at(1) });
    const other = claim({ id: "other", runId: "r2", requestedAt: at(2) });
    expect(admitPipeline([holder, mine, other], ON, { runKey: "r1", repositoryFullName: "acme/web", isRollback: false })).toMatchObject({ kind: "wait", joinClaimId: "mine", position: 1 });
    expect(admitPipeline([holder, mine, other], ON, { runKey: "r2", repositoryFullName: "acme/web", isRollback: false })).toMatchObject({ kind: "wait", joinClaimId: "other", position: 2, ahead: 2 });
  });

  it("takes its turn, and a retry while holding changes nothing", () => {
    const turn = claim({ id: "t", runId: "r1", state: "turn", turnAt: at(3) });
    expect(admitPipeline([turn], ON, { runKey: "r1", repositoryFullName: "acme/web", isRollback: false })).toEqual({ kind: "go", reuseClaimId: "t", alreadyHolding: false });
    const active = { ...turn, state: "active" as const, startedAt: at(4) };
    expect(admitPipeline([active], ON, { runKey: "r1", repositoryFullName: "acme/web", isRollback: false })).toEqual({ kind: "go", reuseClaimId: "t", alreadyHolding: true });
  });

  it("puts a rollback ahead of ordinary deploys", () => {
    const holder = claim({ id: "h", state: "active", startedAt: at(0), runId: "x" });
    const waiting = claim({ id: "w", runId: "y", requestedAt: at(1) });
    expect(admitPipeline([holder, waiting], ON, { runKey: "rb", repositoryFullName: "acme/web", isRollback: true })).toMatchObject({ kind: "wait", position: 1 });
  });
});

describe("a pipeline in the lane", () => {
  it("has 15 minutes to ask again once its turn comes, and is never cleared by V19", () => {
    const t = claim({ id: "t", state: "turn", turnAt: at(0) });
    expect(holdDeadline(t, ON)?.toISOString()).toBe(at(15).toISOString());
    expect(laneStep([t], ON, at(5))).toEqual([]);
    expect(laneStep([t], ON, at(16))).toEqual([{ kind: "expire", claimId: "t", reason: "turn_expired" }]);
    const w = claim({ id: "w" });
    expect(laneStep([w], ON, at(1))).toEqual([{ kind: "turn", claimId: "w" }]);
  });

  it("holds until the environment's limit when it never says it finished", () => {
    const a = claim({ id: "a", state: "active", startedAt: at(0) });
    expect(laneStep([a], ON, at(61))).toEqual([{ kind: "expire", claimId: "a", reason: "hold_expired" }]);
  });

  it("is described in plain words", () => {
    expect(holderSentence(claim({ state: "turn", turnAt: at(0) }), at(1))).toBe("It is Dana's turn to deploy acme/api@main; waiting for their pipeline to start");
    expect(entrySource({ source: "pipeline", runId: "jenkins-api-442", isRollback: false })).toBe("Pipeline jenkins-api-442");
    const msg = busyMessage("Production", { kind: "wait", joinClaimId: null, holder: claim({ state: "active", startedAt: at(0) }), position: 2, ahead: 2 }, at(12), false, true);
    expect(msg).toBe("Dana is deploying acme/api@main (12 min) to Production. You're 2nd in line. Ask again to keep your place; when it's your turn, ask again within 15 minutes to take it.");
  });
});

describe("parsePipelineLaneRequest", () => {
  it("accepts a full request and a finished one without a repository", () => {
    expect(parsePipelineLaneRequest({ environment: "production", runKey: "gh/acme/api/9912#1", repository: "acme/api", ref: "v2.4.0", commit: "3f2a91c", rollback: true }))
      .toEqual({ ok: true, value: { environment: "production", runKey: "gh/acme/api/9912#1", repository: "acme/api", ref: "v2.4.0", commit: "3f2a91c", rollback: true, result: null } });
    expect(parsePipelineLaneRequest({ environment: "production", runKey: "r1", result: "failed" }, { finished: true })).toMatchObject({ ok: true, value: { result: "failed", repository: "" } });
  });

  it("says what is wrong", () => {
    expect(parsePipelineLaneRequest({ environment: "Prod!", runKey: "r", repository: "a" })).toMatchObject({ ok: false, detail: expect.stringContaining("slug") });
    expect(parsePipelineLaneRequest({ environment: "production", runKey: " spaced key", repository: "a" })).toMatchObject({ ok: false, detail: expect.stringContaining("runKey") });
    expect(parsePipelineLaneRequest({ environment: "production", runKey: "r" })).toMatchObject({ ok: false, detail: expect.stringContaining("repository") });
    expect(parsePipelineLaneRequest({ environment: "production", runKey: "r", repository: "a", commit: "zz" })).toMatchObject({ ok: false, detail: expect.stringContaining("commit") });
    expect(parsePipelineLaneRequest({ environment: "production", runKey: "r", repository: "a", result: "failed" })).toMatchObject({ ok: false, detail: expect.stringContaining("finished") });
    expect(parsePipelineLaneRequest({ environment: "production", runKey: "r", repository: "a", force: true })).toMatchObject({ ok: false, detail: "Unknown field: force." });
  });
});
