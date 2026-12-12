import { describe, expect, it } from "vitest";
import {
  admitExternalGate, admitV19Deploy, boardEnvironment, externalProviderLabel, holderSentence, buildTimeline, busyMessage, durationWords, holdDeadline, laneOrder, laneStep,
  matchEnvironment, ordinal, parseLaneSettings, parseProtectionRuleRequest, parseWorkflowRunCompleted, runFinishedWell,
  type LaneClaim, type LaneSettings,
} from "../laneKernel";

const T0 = new Date("2026-12-06T12:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let n = 0;
function claim(p: Partial<LaneClaim>): LaneClaim {
  n += 1;
  return {
    id: p.id ?? `c${n}`, source: "v19_deploy", state: "waiting", repositoryFullName: "acme/api", ref: "main", runId: null, executionId: null,
    actorUserId: `u${n}`, actorLabel: `Person ${n}`, isRollback: false, requestedAt: at(0), turnAt: null, startedAt: null, ...p,
  };
}
const ON: LaneSettings = { mode: "one_at_a_time", maxHoldMinutes: 60, needsApproval: false };

describe("laneOrder", () => {
  it("puts holders first, then rollbacks, then oldest first, and drops closed claims", () => {
    const a = claim({ id: "a", requestedAt: at(1) });
    const b = claim({ id: "b", requestedAt: at(5), isRollback: true });
    const c = claim({ id: "c", state: "active", requestedAt: at(9), startedAt: at(9) });
    const d = claim({ id: "d", state: "finished" });
    expect(laneOrder([a, b, c, d]).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
});

describe("slot holders in the line", () => {
  it("go after rollbacks and before everyone else, oldest first among themselves", () => {
    const plain = claim({ id: "plain", requestedAt: at(1) });
    const slotLate = claim({ id: "slotLate", requestedAt: at(6), inSlot: true });
    const slotEarly = claim({ id: "slotEarly", requestedAt: at(4), inSlot: true });
    const rollback = claim({ id: "rb", requestedAt: at(8), isRollback: true });
    expect(laneOrder([plain, slotLate, slotEarly, rollback]).map((x) => x.id)).toEqual(["rb", "slotEarly", "slotLate", "plain"]);
  });
  it("get the next turn when the lane frees, ahead of someone who asked earlier", () => {
    const plain = claim({ id: "plain", requestedAt: at(1) });
    const holder = claim({ id: "slot", requestedAt: at(5), inSlot: true });
    expect(laneStep([plain, holder], ON, at(10))).toEqual([{ kind: "turn", claimId: "slot" }]);
  });
  it("wait only for rollbacks and other slot holders when joining", () => {
    const active = claim({ id: "a", state: "active", startedAt: at(0) });
    const plain = claim({ id: "plain", requestedAt: at(1) });
    const otherSlot = claim({ id: "os", requestedAt: at(2), inSlot: true });
    const r = admitV19Deploy([active, plain, otherSlot], ON, { userId: "me", repositoryFullName: "acme/web", isRollback: false, inSlot: true });
    expect(r).toMatchObject({ kind: "wait", position: 2, ahead: 2 });
    const free = admitV19Deploy([plain], ON, { userId: "me", repositoryFullName: "acme/web", isRollback: false, inSlot: true });
    expect(free).toEqual({ kind: "go", reuseClaimId: null });
  });
  it("say so on the board and in the busy message", () => {
    const view = boardEnvironment({ environmentId: "e", name: "Production", slug: "production", tier: "prod", settings: ON, claims: [claim({ id: "s", inSlot: true })], running: [], viewerUserId: null, now: at(1) });
    expect(view.queue[0].inSlot).toBe(true);
    const wait = admitV19Deploy([claim({ state: "active", startedAt: at(0) })], ON, { userId: "me", repositoryFullName: "acme/web", isRollback: false, inSlot: true });
    if (wait.kind !== "wait") throw new Error("expected wait");
    expect(busyMessage("Production", wait, at(1), true)).toContain("You're in your booked slot, so only rollbacks and other slot holders go before you.");
    expect(busyMessage("Production", wait, at(1))).not.toContain("booked slot");
  });
});

describe("laneStep", () => {
  it("gives the turn to the first waiting claim when the lane is free", () => {
    const a = claim({ id: "a", requestedAt: at(1) });
    const b = claim({ id: "b", requestedAt: at(2) });
    expect(laneStep([b, a], ON, at(3))).toEqual([{ kind: "turn", claimId: "a" }]);
  });

  it("clears a GitHub run on its turn when no approval rule applies", () => {
    const g = claim({ id: "g", source: "github_run", runId: "77" });
    expect(laneStep([g], ON, at(1))).toEqual([{ kind: "turn", claimId: "g" }, { kind: "clear", claimId: "g" }]);
  });

  it("leaves a GitHub run waiting for a person when the environment needs approval", () => {
    const g = claim({ id: "g", source: "github_run", runId: "77" });
    expect(laneStep([g], { ...ON, needsApproval: true }, at(1))).toEqual([{ kind: "turn", claimId: "g" }]);
  });

  it("does nothing while someone holds the lane", () => {
    const h = claim({ id: "h", state: "active", startedAt: at(0) });
    const w = claim({ id: "w", requestedAt: at(1) });
    expect(laneStep([h, w], ON, at(10))).toEqual([]);
  });

  it("expires a hold past the limit and passes the turn on in the same step", () => {
    const h = claim({ id: "h", state: "active", startedAt: at(0) });
    const w = claim({ id: "w", requestedAt: at(1) });
    expect(laneStep([h, w], ON, at(60))).toEqual([{ kind: "expire", claimId: "h", reason: "hold_expired" }, { kind: "turn", claimId: "w" }]);
  });

  it("gives a V19 deploy 15 minutes to start once it is its turn", () => {
    const t = claim({ id: "t", state: "turn", turnAt: at(0) });
    expect(laneStep([t], ON, at(14))).toEqual([]);
    expect(laneStep([t], ON, at(15))).toEqual([{ kind: "expire", claimId: "t", reason: "turn_expired" }]);
  });

  it("cancels everyone waiting when the lane is switched off, but leaves holders alone", () => {
    const h = claim({ id: "h", state: "active", startedAt: at(0) });
    const w = claim({ id: "w" });
    expect(laneStep([h, w], { ...ON, mode: "off" }, at(1))).toEqual([{ kind: "cancel", claimId: "w", reason: "lane_switched_off" }]);
  });
});

describe("holdDeadline", () => {
  it("uses the hold limit for active claims and GitHub turns, 15 minutes for V19 turns", () => {
    expect(holdDeadline(claim({ state: "active", startedAt: at(0) }), ON)).toEqual(at(60));
    expect(holdDeadline(claim({ state: "turn", turnAt: at(0), source: "github_run" }), ON)).toEqual(at(60));
    expect(holdDeadline(claim({ state: "turn", turnAt: at(0) }), ON)).toEqual(at(15));
    expect(holdDeadline(claim({ state: "waiting" }), ON)).toBeNull();
  });
});

describe("admitV19Deploy", () => {
  const who = { userId: "me", repositoryFullName: "acme/api", isRollback: false };

  it("lets everyone through when the lane is off", () => {
    expect(admitV19Deploy([claim({ state: "active", startedAt: at(0) })], { mode: "off" }, who)).toEqual({ kind: "go", reuseClaimId: null });
  });

  it("lets a deploy straight through when the lane is free", () => {
    expect(admitV19Deploy([], ON, who)).toEqual({ kind: "go", reuseClaimId: null });
  });

  it("puts a deploy in line behind the holder and anyone waiting", () => {
    const h = claim({ id: "h", state: "active", startedAt: at(0) });
    const w = claim({ id: "w", requestedAt: at(1) });
    const r = admitV19Deploy([h, w], ON, who);
    expect(r).toMatchObject({ kind: "wait", joinClaimId: null, position: 2, ahead: 2 });
    if (r.kind === "wait") expect(r.holder?.id).toBe("h");
  });

  it("uses the turn it was given", () => {
    const mine = claim({ id: "m", state: "turn", turnAt: at(0), actorUserId: "me" });
    expect(admitV19Deploy([mine], ON, who)).toEqual({ kind: "go", reuseClaimId: "m" });
  });

  it("keeps the same place in line on a retry", () => {
    const h = claim({ id: "h", state: "active", startedAt: at(0) });
    const other = claim({ id: "o", requestedAt: at(1) });
    const mine = claim({ id: "m", requestedAt: at(2), actorUserId: "me" });
    expect(admitV19Deploy([h, other, mine], ON, who)).toMatchObject({ kind: "wait", joinClaimId: "m", position: 2, ahead: 2 });
  });

  it("lets a rollback jump ordinary deploys but not other rollbacks", () => {
    const h = claim({ id: "h", state: "active", startedAt: at(0) });
    const w1 = claim({ id: "w1", requestedAt: at(1) });
    const rb = claim({ id: "rb", requestedAt: at(2), isRollback: true });
    expect(admitV19Deploy([h, w1, rb], ON, { ...who, isRollback: true })).toMatchObject({ kind: "wait", position: 2, ahead: 2 });
    expect(admitV19Deploy([w1], ON, { ...who, isRollback: true })).toEqual({ kind: "go", reuseClaimId: null });
  });
});

describe("words", () => {
  it("ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th"]);
  });
  it("durations", () => {
    expect([0, 5, 60, 75].map(durationWords)).toEqual(["under a minute", "5 min", "1 h", "1 h 15 min"]);
  });
  it("tells a waiting person who is deploying and their place", () => {
    const h = claim({ state: "active", startedAt: at(0), actorLabel: "Dana", repositoryFullName: "acme/web", ref: "main" });
    const msg = busyMessage("Production", { kind: "wait", joinClaimId: null, holder: h, position: 2, ahead: 2 }, at(12));
    expect(msg).toBe("Dana is deploying acme/web@main (12 min) to Production. You're 2nd in line. V19 lets you deploy when it's your turn (you then have 15 minutes to start).");
  });
});

describe("parseLaneSettings", () => {
  it("accepts the two modes and a hold between 5 and 720 minutes", () => {
    expect(parseLaneSettings({ mode: "one_at_a_time" })).toEqual({ ok: true, mode: "one_at_a_time", maxHoldMinutes: 60 });
    expect(parseLaneSettings({ mode: "off", maxHoldMinutes: 720 })).toEqual({ ok: true, mode: "off", maxHoldMinutes: 720 });
    expect(parseLaneSettings({ mode: "queue" })).toEqual({ ok: false, error: "invalid_lane_mode" });
    expect(parseLaneSettings({ mode: "off", maxHoldMinutes: 4 })).toEqual({ ok: false, error: "invalid_max_hold" });
    expect(parseLaneSettings({ mode: "off", maxHoldMinutes: 30.5 })).toEqual({ ok: false, error: "invalid_max_hold" });
  });
});

describe("boardEnvironment", () => {
  const base = { environmentId: "e1", name: "Production", slug: "production", tier: "production", settings: ON, now: at(20) };

  it("says nobody is deploying on a quiet environment", () => {
    const b = boardEnvironment({ ...base, claims: [], running: [], viewerUserId: "me" });
    expect(b.sentence).toBe("Nobody is deploying to Production.");
    expect(b.overlap).toBe(false);
  });

  it("shows the viewer their place in line", () => {
    const h = claim({ state: "active", startedAt: at(0), actorLabel: "Dana", executionId: "x1" });
    const w = claim({ actorUserId: "me", requestedAt: at(5) });
    const b = boardEnvironment({ ...base, claims: [h, w], running: [{ executionId: "x1", repositoryFullName: "acme/api", ref: "main", actorLabel: "Dana", actorUserId: "u", startedAt: at(0) }], viewerUserId: "me" });
    expect(b.sentence).toBe("Dana is deploying acme/api@main (20 min). You're 1st in line.");
    expect(b.queue[0]).toMatchObject({ mine: true, position: 1 });
    expect(b.overlap).toBe(false);
  });

  it("flags two V19 deploys running at once", () => {
    const run = (id: string, who: string) => ({ executionId: id, repositoryFullName: "acme/api", ref: "main", actorLabel: who, actorUserId: who, startedAt: at(0) });
    const b = boardEnvironment({ ...base, settings: { ...ON, mode: "off" }, claims: [], running: [run("x1", "Dana"), run("x2", "Lee")], viewerUserId: null });
    expect(b.overlap).toBe(true);
    expect(b.sentence).toBe("2 deploys are running at once: Dana, Lee.");
  });

  it("tells the viewer it is their turn", () => {
    const t = claim({ state: "turn", turnAt: at(19), actorUserId: "me" });
    expect(boardEnvironment({ ...base, claims: [t], running: [], viewerUserId: "me" }).sentence).toBe("It's your turn to deploy to Production. Start within 15 minutes or the next person goes.");
  });
});

describe("buildTimeline", () => {
  it("merges lane events and deploys newest first, showing a V19 start once", () => {
    const events = [
      { id: "1", kind: "queued" as const, actorLabel: "Lee", repositoryFullName: "acme/api", ref: "main", runId: null, detail: "Joined the line as next", at: at(1) },
      { id: "2", kind: "started" as const, actorLabel: "Dana", repositoryFullName: "acme/api", ref: "main", runId: null, detail: "Started deploying acme/api@main", at: at(0) },
      { id: "3", kind: "conflict" as const, actorLabel: "V19", repositoryFullName: null, ref: null, runId: null, detail: "Two deploys overlapped", at: at(3) },
    ];
    const executions = [{ id: "x", actorLabel: "Dana", repositoryFullName: "acme/api", ref: "main", status: "completed", conclusion: "failure", createdAt: at(0), completedAt: at(2), workflowUrl: "https://github.com/acme/api/actions/runs/1" }];
    const t = buildTimeline(events, executions);
    expect(t.map((e) => e.what)).toEqual(["Two deploys overlapped", "Deploy of acme/api@main ended: failure", "Joined the line as next", "Started a deploy of acme/api@main"]);
    expect(t[0].tone).toBe("bad");
    expect(t[1].tone).toBe("bad");
  });
});

describe("GitHub payloads", () => {
  const request = {
    action: "requested", environment: "production", ref: "refs/heads/main", sha: "abc",
    deployment_callback_url: "https://api.github.com/repos/acme/api/actions/runs/123/deployment_protection_rule",
    repository: { full_name: "acme/api" }, deployment: { creator: { login: "dana" } }, sender: { login: "bot" },
  };

  it("reads a deployment protection rule request", () => {
    expect(parseProtectionRuleRequest(request)).toEqual({ repositoryFullName: "acme/api", environment: "production", runId: "123", callbackUrl: request.deployment_callback_url, ref: "main", sha: "abc", actorLogin: "dana" });
  });

  it("refuses a callback URL that points at another repository or host", () => {
    expect(parseProtectionRuleRequest({ ...request, deployment_callback_url: "https://api.github.com/repos/evil/x/actions/runs/1/deployment_protection_rule" })).toBeNull();
    expect(parseProtectionRuleRequest({ ...request, deployment_callback_url: "https://example.com/repos/acme/api/actions/runs/1/deployment_protection_rule" })).toBeNull();
    expect(parseProtectionRuleRequest({ ...request, action: "created" })).toBeNull();
  });

  it("reads a completed workflow run", () => {
    expect(parseWorkflowRunCompleted({ action: "completed", workflow_run: { id: 9, conclusion: "success" }, repository: { full_name: "acme/api" } })).toEqual({ repositoryFullName: "acme/api", runId: "9", conclusion: "success" });
    expect(parseWorkflowRunCompleted({ action: "requested", workflow_run: { id: 9 }, repository: { full_name: "acme/api" } })).toBeNull();
  });

  it("matches a GitHub environment to a V19 environment by slug, then name", () => {
    const envs = [{ slug: "prod", name: "Production" }, { slug: "staging", name: "Staging" }];
    expect(matchEnvironment(envs, "PROD")).toBe(envs[0]);
    expect(matchEnvironment(envs, "staging")).toBe(envs[1]);
    expect(matchEnvironment(envs, "Production")).toBe(envs[0]);
    expect(matchEnvironment(envs, "qa")).toBeNull();
  });
});

describe("outside pipelines (external_gate)", () => {
  const ext = (p: Partial<LaneClaim>) => claim({ source: "external_gate", provider: "azure_devops", repositoryFullName: "contoso · web · run 4821", ref: null, actorUserId: null, actorLabel: "Azure DevOps", ...p });

  it("is cleared on its turn even when the environment needs an approver: V19 already approved it", () => {
    const e = ext({ id: "e" });
    expect(laneStep([e], { ...ON, needsApproval: true }, at(1))).toEqual([{ kind: "turn", claimId: "e" }, { kind: "clear", claimId: "e" }]);
    const g = claim({ id: "g", source: "github_run", runId: "9" });
    expect(laneStep([g], { ...ON, needsApproval: true }, at(1))).toEqual([{ kind: "turn", claimId: "g" }]);
  });

  it("is cleared again while its turn stands (the tool was unreachable)", () => {
    const e = ext({ id: "e", state: "turn", turnAt: at(0) });
    expect(laneStep([e], ON, at(5))).toEqual([{ kind: "clear", claimId: "e" }]);
  });

  it("waits behind a V19 deploy that holds the lane, in request order", () => {
    const holder = claim({ id: "h", state: "active", startedAt: at(0) });
    const first = claim({ id: "w1", requestedAt: at(1) });
    const e = ext({ id: "e", externalGateId: "gate1", requestedAt: at(2) });
    expect(admitExternalGate([holder, first, e], ON, "gate1")).toMatchObject({ kind: "wait", claimId: "e", position: 2, holder: { id: "h" } });
  });

  it("goes when its own claim holds the lane, joins when it has none, and always goes with the lane off", () => {
    const e = ext({ id: "e", externalGateId: "gate1", state: "turn", turnAt: at(0) });
    expect(admitExternalGate([e], ON, "gate1")).toEqual({ kind: "go", claimId: "e" });
    expect(admitExternalGate([e], ON, "gate2")).toEqual({ kind: "join" });
    expect(admitExternalGate([e], { mode: "off" }, "gate2")).toEqual({ kind: "go", claimId: null });
  });

  it("says which tool V19 is telling, and labels unknown tools plainly", () => {
    expect(holderSentence(ext({ state: "turn", turnAt: at(0) }), at(1))).toBe("It is Azure DevOps's turn to deploy contoso · web · run 4821; V19 is telling Azure DevOps it may go");
    expect(externalProviderLabel("octopus")).toBe("Octopus Deploy");
    expect(externalProviderLabel("jenkins")).toBe("Outside pipeline");
  });

  it("carries the tool on the board entry", () => {
    const env = boardEnvironment({ environmentId: "env", name: "Prod", slug: "prod", tier: "prod", settings: ON, claims: [ext({ id: "e", state: "active", startedAt: at(0), provider: "gitlab", actorLabel: "GitLab" })], running: [], viewerUserId: null, now: at(3) });
    expect(env.holder).toMatchObject({ source: "external_gate", provider: "gitlab" });
    expect(env.sentence).toBe("GitLab is deploying contoso · web · run 4821 (3 min).");
  });
});

describe("runs waiting for a booked slot (deploy calendar round 5)", () => {
  it("passes over a held run and gives the turn to the next one in line", () => {
    const held = claim({ id: "held", source: "github_run", runId: "9", slotHeld: true, requestedAt: at(0) });
    const next = claim({ id: "next", requestedAt: at(1) });
    expect(laneStep([held, next], ON, at(2))).toEqual([{ kind: "turn", claimId: "next" }]);
  });

  it("does nothing while the only run in line is held, and goes on once a slot covers it", () => {
    const run = claim({ id: "run", source: "github_run", runId: "9", slotHeld: true });
    expect(laneStep([run], ON, at(2))).toEqual([]);
    expect(laneStep([{ ...run, slotHeld: false }], ON, at(3))).toEqual([{ kind: "turn", claimId: "run" }, { kind: "clear", claimId: "run" }]);
  });

  it("does not clear a run whose slot closed after it got its turn", () => {
    const run = claim({ id: "run", source: "github_run", runId: "9", state: "turn", turnAt: at(0), slotHeld: true });
    expect(laneStep([run], ON, at(5))).toEqual([]);
    expect(laneStep([{ ...run, slotHeld: false }], ON, at(5))).toEqual([{ kind: "clear", claimId: "run" }]);
  });

  it("shows the held run on the board", () => {
    const env = boardEnvironment({ environmentId: "e", name: "Production", slug: "production", tier: "production", settings: ON, claims: [claim({ id: "run", source: "github_run", runId: "9", slotHeld: true })], running: [], viewerUserId: null, now: at(2) });
    expect(env.queue[0].slotHeld).toBe(true);
  });

  it("reads whether a finished run succeeded only from V19's own wording", () => {
    expect(runFinishedWell("acme/api run 77 finished; the lane is free")).toBe(true);
    expect(runFinishedWell("Octopus Deploy run Release 41 finished in Octopus Deploy; the lane is free")).toBe(true);
    expect(runFinishedWell("acme/api run 77 ended (failure); the lane is free")).toBe(false);
    expect(runFinishedWell("GitLab run x ended in GitLab (failed); the lane is free")).toBe(false);
    expect(runFinishedWell("Harness run x failed in Harness; the lane is free")).toBe(false);
    expect(runFinishedWell(null)).toBe(false);
  });
});
