import { describe, expect, it } from "vitest";
import { awaitsDecision, decisionRefusal, isSkipped, onFailureLabel, parseOnFailure, pauseExpired, pauseSentence } from "../guidedFailure";
import { NEEDS_DECISION, rolloutOverallStatus, rolloutSentence, rolloutStep } from "../rolloutKernel";
import { deployNextAction, deploySummary, orderDeploys, serverTone, type DeployRowInput } from "../deployPresentation";

const job = (id: string, batch: number, status: string, extra: Record<string, unknown> = {}) => ({ id, serverId: id, batch, status, reason: null, failedStep: null, finishedAt: null, onFailure: "ask", decision: null, ...extra });

describe("guided failure rules", () => {
  it("parses the target setting strictly", () => {
    expect(parseOnFailure(undefined)).toEqual({ ok: true, value: "stop" });
    expect(parseOnFailure("ask")).toEqual({ ok: true, value: "ask" });
    expect(parseOnFailure("retry")).toEqual({ ok: false, error: "on_failure_invalid" });
    expect(onFailureLabel("ask")).toMatch(/pause and ask/);
  });

  it("waits only on a failure or timeout with the setting on and no answer yet; a person's stop never waits", () => {
    expect(awaitsDecision(job("a", 0, "failed"))).toBe(true);
    expect(awaitsDecision(job("a", 0, "timed_out"))).toBe(true);
    expect(awaitsDecision(job("a", 0, "cancelled"))).toBe(false);
    expect(awaitsDecision(job("a", 0, "failed", { onFailure: null }))).toBe(false);
    expect(awaitsDecision(job("a", 0, "failed", { decision: "stop" }))).toBe(false);
    expect(isSkipped(job("a", 0, "failed", { decision: "skip" }))).toBe(true);
  });

  it("refuses retry past three attempts and a skip that would deploy nowhere", () => {
    const failed = job("a", 0, "failed", { attempt: 3 });
    expect(decisionRefusal(failed, "retry", [failed])).toBe("attempt_limit");
    expect(decisionRefusal(failed, "skip", [failed, job("b", 0, "cancelled")])).toBe("skip_needs_success");
    expect(decisionRefusal(failed, "skip", [failed, job("b", 1, "held")])).toBeNull();
    expect(decisionRefusal(job("a", 0, "succeeded"), "stop", [])).toBe("not_waiting");
  });

  it("a pause ends after 24 hours and says nothing ran after it", () => {
    const at = new Date("2026-12-12T00:00:00Z");
    expect(pauseExpired(at, new Date("2026-12-12T23:59:00Z"))).toBe(false);
    expect(pauseExpired(at, new Date("2026-12-13T00:00:00Z"))).toBe(true);
    expect(pauseSentence("web-2", "Ship", "failed", 2)).toBe("Paused: “Ship” failed on web-2 (attempt 2 of 3). Nothing else starts until someone decides. Steps already run are not undone.");
  });
});

describe("the rollout with a pause", () => {
  it("releases nothing and closes nothing while a server waits", () => {
    const step = rolloutStep([job("a", 0, "failed"), job("b", 1, "held")]);
    expect(step).toEqual({ release: [], cancel: [], close: null, waiting: ["a"] });
  });

  it("a skipped server lets the next batch go and the rollout close as a success only if something went out", () => {
    expect(rolloutStep([job("a", 0, "failed", { decision: "skip" }), job("b", 1, "held")]).release).toEqual(["b"]);
    expect(rolloutStep([job("a", 0, "failed", { decision: "skip" }), job("b", 1, "succeeded")]).close?.status).toBe("succeeded");
    expect(rolloutStep([job("a", 0, "failed", { decision: "skip" })]).close?.status).toBe("cancelled");
  });

  it("a stop answer stops the rollout like any failure", () => {
    const step = rolloutStep([job("a", 0, "failed", { decision: "stop" }), job("b", 1, "held")]);
    expect(step.cancel).toEqual(["b"]);
  });

  it("says where it paused and what waits", () => {
    const views = [job("a", 0, "succeeded"), job("b", 1, "failed", { failedStep: "Ship" }), job("c", 2, "held")].map((j) => ({ ...j, jobId: j.id, serverName: `web-${j.id}` }));
    expect(rolloutSentence(views)).toBe("Paused after 1 of 3 servers: “Ship” failed on web-b. Waiting for someone to retry it, go on without it, or stop; 1 server not started yet.");
    expect(rolloutOverallStatus(views)).toBe(NEEDS_DECISION);
  });
});

describe("how a paused deploy is shown", () => {
  const paused: DeployRowInput = { id: "dpl_a", repository: "acme/web", commitSha: "a".repeat(40), status: NEEDS_DECISION, reason: null, failedStep: "Ship", rollbackOf: null, createdAt: "2026-12-12T00:00:00Z", finishedAt: null, durationMs: null, steps: [], paused: { jobId: "dpl_a", serverName: "web-1", failedStep: "Ship", attempt: 1 } };
  const running: DeployRowInput = { ...paused, id: "dpl_b", status: "running", paused: null, createdAt: "2026-12-12T01:00:00Z" };
  it("comes first, with its decision as the one action, and is counted above the list", () => {
    expect(orderDeploys([running, paused], Date.parse("2026-12-12T02:00:00Z"))[0].id).toBe("dpl_a");
    expect(deployNextAction(paused)).toEqual({ kind: "decide", label: "Retry, go on without it, or stop", jobId: "dpl_a", canRetry: true });
    expect(deployNextAction({ ...paused, paused: { ...paused.paused!, attempt: 3 } })).toMatchObject({ canRetry: false });
    expect(deploySummary([paused, running], Date.now())).toBe("1 paused, waiting for you · 1 in progress");
  });
  it("marks paused and skipped servers in their own words", () => {
    expect(serverTone({ status: "failed", reason: null, onFailure: "ask", decision: null })).toBe("paused");
    expect(serverTone({ status: "failed", reason: null, onFailure: "ask", decision: "skip" })).toBe("skipped");
  });
});
