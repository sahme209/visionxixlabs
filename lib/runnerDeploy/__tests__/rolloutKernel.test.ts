import { describe, expect, it } from "vitest";
import {
  batchSize, focusServer, parseRolloutWindow, rolloutBatches, rolloutOverallStatus, rolloutSentence, rolloutStep, rolloutWindowLabel, rolloutWindowText, untouchedServers, type RolloutJob,
} from "../rolloutKernel";

const job = (id: string, batch: number, status: string, extra: Partial<RolloutJob> = {}): RolloutJob => ({ id, serverId: `s-${id}`, batch, status, reason: null, failedStep: null, finishedAt: null, ...extra });
const view = (name: string, batch: number, status: string, extra: Record<string, unknown> = {}) => ({ jobId: `j-${name}`, serverId: `s-${name}`, serverName: name, batch, status, reason: null as string | null, failedStep: null as string | null, ...extra });

describe("rolling window", () => {
  it("reads all, a count or a percentage, and refuses anything else", () => {
    expect(parseRolloutWindow(null)).toEqual({ ok: true, window: { kind: "all" } });
    expect(parseRolloutWindow("all")).toEqual({ ok: true, window: { kind: "all" } });
    expect(parseRolloutWindow("2")).toEqual({ ok: true, window: { kind: "count", size: 2 } });
    expect(parseRolloutWindow("25%")).toEqual({ ok: true, window: { kind: "percent", percent: 25 } });
    for (const bad of ["0", "21", "5%", "101%", "half", 3, "1.5"]) expect(parseRolloutWindow(bad).ok).toBe(false);
    expect(rolloutWindowText({ kind: "all" })).toBeNull();
    expect(rolloutWindowText({ kind: "percent", percent: 50 })).toBe("50%");
  });
  it("splits servers in order, rounding a percentage up so no batch is empty", () => {
    expect(batchSize({ kind: "percent", percent: 25 }, 5)).toBe(2);
    expect(batchSize({ kind: "percent", percent: 10 }, 3)).toBe(1);
    expect(rolloutBatches(["a", "b", "c", "d", "e"], { kind: "count", size: 2 })).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    expect(rolloutBatches(["a", "b"], { kind: "all" })).toEqual([["a", "b"]]);
    expect(rolloutBatches([], { kind: "all" })).toEqual([]);
  });
  it("says the plan in plain words", () => {
    expect(rolloutWindowLabel({ kind: "count", size: 1 }, 3)).toBe("One server at a time, in 3 batches; each batch must succeed before the next starts");
    expect(rolloutWindowLabel({ kind: "all" }, 3)).toBe("On all 3 servers at once");
    expect(rolloutWindowLabel({ kind: "count", size: 1 }, 1)).toBe("On one server");
  });
});

describe("rolloutStep", () => {
  it("releases the next batch only when every server before it succeeded", () => {
    expect(rolloutStep([job("a", 0, "succeeded"), job("b", 1, "held"), job("c", 2, "held")])).toEqual({ release: ["b"], cancel: [], close: null });
    expect(rolloutStep([job("a", 0, "succeeded"), job("x", 0, "running"), job("b", 1, "held")])).toEqual({ release: [], cancel: [], close: null });
  });
  it("closes as a success only when every server succeeded", () => {
    expect(rolloutStep([job("a", 0, "succeeded"), job("b", 1, "succeeded")]).close).toEqual({ status: "succeeded", cause: null });
  });
  it("stops on a failure: servers not started are cancelled, a running one finishes first", () => {
    const failed = job("a", 0, "failed", { failedStep: "Migrate", finishedAt: "2026-12-09T12:00:00Z" });
    const step = rolloutStep([failed, job("x", 0, "running"), job("b", 1, "held"), job("c", 1, "queued")]);
    expect(step.cancel).toEqual(["b", "c"]);
    expect(step.close).toBeNull();
    const done = rolloutStep([failed, job("x", 0, "succeeded"), job("b", 1, "cancelled", { reason: "rollout_stopped" })]);
    expect(done.close).toMatchObject({ status: "failed", cause: { id: "a" } });
  });
  it("names the first server to go wrong for its own reason, never one cancelled because of it", () => {
    const step = rolloutStep([
      job("b", 1, "cancelled", { reason: "rollout_stopped", finishedAt: "2026-12-09T11:00:00Z" }),
      job("a", 0, "timed_out", { reason: "runner_stopped_reporting", finishedAt: "2026-12-09T12:00:00Z" }),
    ]);
    expect(step.close).toMatchObject({ status: "timed_out", cause: { id: "a" } });
  });
  it("a rollout stopped by a person between batches closes as cancelled, not a success", () => {
    expect(rolloutStep([job("a", 0, "succeeded"), job("b", 1, "cancelled", { reason: "rollout_stopped" })]).close).toEqual({ status: "cancelled", cause: null });
  });
  it("is safe on no jobs", () => {
    expect(rolloutStep([])).toEqual({ release: [], cancel: [], close: null });
  });
});

describe("rollout views", () => {
  it("says how far it got, where it stopped and what was never touched", () => {
    const servers = [view("web-1", 0, "succeeded"), view("web-2", 1, "failed", { failedStep: "Migrate" }), view("web-3", 2, "cancelled", { reason: "rollout_stopped" }), view("web-4", 2, "cancelled", { reason: "rollout_stopped" })];
    expect(rolloutSentence(servers)).toBe("Stopped after 1 of 4 servers: “Migrate” failed on web-2. Not touched: web-3 and web-4.");
    expect(untouchedServers(servers).map((s) => s.serverName)).toEqual(["web-3", "web-4"]);
    expect(rolloutOverallStatus(servers)).toBe("failed");
    expect(focusServer(servers).serverName).toBe("web-2");
  });
  it("names the batch running now and what waits after it", () => {
    const servers = [view("web-1", 0, "succeeded"), view("web-2", 1, "running"), view("web-3", 2, "held")];
    expect(rolloutSentence(servers)).toBe("1 of 3 servers done; batch 2 of 3 on web-2, 1 waiting after it.");
    expect(rolloutOverallStatus(servers)).toBe("running");
    expect(focusServer(servers).serverName).toBe("web-2");
  });
  it("says a person stopped it, and when everything went out", () => {
    expect(rolloutSentence([view("web-1", 0, "succeeded"), view("web-2", 1, "cancelled", { reason: "rollout_stopped" })])).toBe("Stopped by a person after 1 of 2 servers. Not touched: web-2.");
    expect(rolloutSentence([view("a", 0, "succeeded"), view("b", 1, "succeeded")])).toBe("Went out on all 2 servers, in 2 batches.");
    expect(rolloutOverallStatus([view("a", 0, "succeeded"), view("b", 1, "held")])).toBe("running");
  });
  it("says a running server is finishing what it started when the rollout stopped", () => {
    expect(rolloutSentence([view("a", 0, "failed"), view("b", 0, "running"), view("c", 1, "held")])).toBe("Stopped after 0 of 3 servers: it failed on a. b is finishing the steps already started. Not touched: c.");
  });
});
