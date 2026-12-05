import { describe, expect, it } from "vitest";
import { sandboxReducer, seedState, type SandboxState } from "../../demo/sandbox/sandboxEngine";
import { HEAD_HASH, TOUR_TOTAL, buildSampleReceipt, tourActions, tourStep, verifySampleReceipt, webCryptoSha256 } from "../firstDeployTour";

let clock = Date.UTC(2026, 11, 3, 15, 0, 0);
const press = (s: SandboxState) => tourActions(s, (clock += 1000)).reduce(sandboxReducer, s);
const settle = (s: SandboxState) => { let n = s; for (let i = 0; i < 6; i++) n = sandboxReducer(n, { type: "tick", at: (clock += 900) }); return n; };

/** Presses the guide's one button until it is done, returning each step id seen. */
function walk(): { states: SandboxState[]; ids: string[] } {
  let s = seedState();
  const ids: string[] = [];
  const states: SandboxState[] = [];
  for (let i = 0; i < 12; i++) {
    const step = tourStep(s);
    ids.push(step.id);
    states.push(s);
    if (step.id === "done") break;
    s = step.running ? settle(s) : press(s);
  }
  return { states, ids };
}

describe("first deploy tour", () => {
  it("walks staging, request, self-approval refusal, second-person approval, deploy and done", () => {
    const { ids } = walk();
    expect(ids).toEqual(["staging", "staging", "request", "self_approve", "second_person", "deploying", "done"]);
  });

  it("numbers the steps 1 to 6 and gives a button only where one is needed", () => {
    const { states } = walk();
    const steps = states.map((s) => tourStep(s));
    expect(Math.max(...steps.map((s) => s.number))).toBe(TOUR_TOTAL);
    for (const s of steps) expect(s.action === null).toBe(s.running || s.id === "done" || s.id === "off_path");
  });

  it("records the self-approval refusal and Priya's approval in the sample audit", () => {
    const { states } = walk();
    const last = states.at(-1)!;
    expect(last.audit.some((a) => a.kind === "refused" && a.code === "self_approval" && a.actor === "alex")).toBe(true);
    expect(last.audit.some((a) => a.kind === "approved" && a.actor === "priya")).toBe(true);
  });

  it("follows what happened, not clicks: a rejected request leaves the guided path", () => {
    let s = press(seedState());
    s = settle(s);
    s = press(s); // request production
    const run = s.runs.find((r) => r.env === "production")!;
    s = sandboxReducer(sandboxReducer(s, { type: "switch_actor", actor: "priya", at: (clock += 1) }), { type: "reject", runId: run.id, at: (clock += 1) });
    expect(tourStep(s).id).toBe("off_path");
    expect(tourActions(s, clock)).toEqual([]);
  });

  it("switches back to Alex before asking, so the request is always the engineer's", () => {
    const s = sandboxReducer(seedState(), { type: "switch_actor", actor: "priya", at: 1 });
    const actions = tourActions(s, 2);
    expect(actions[0]).toMatchObject({ type: "switch_actor", actor: "alex" });
  });
});

describe("sample receipt", () => {
  it("is null until production succeeded", async () => {
    expect(await buildSampleReceipt(seedState(), webCryptoSha256)).toBeNull();
  });

  it("chains every sample event and verifies", async () => {
    const last = walk().states.at(-1)!;
    const r = (await buildSampleReceipt(last, webCryptoSha256))!;
    expect(r.sample).toBe(true);
    expect(r.notice).toMatch(/Nothing was deployed/);
    expect(r.requestedBy).toBe("Alex Rivera");
    expect(r.approvedBy).toBe("Priya Shah");
    expect(r.headHash).toMatch(HEAD_HASH);
    expect(r.events.map((e) => e.seq)).toEqual([...r.events.map((e) => e.seq)].sort((a, b) => a - b));
    expect(await verifySampleReceipt(r, webCryptoSha256)).toBe(true);
  });

  it("detects an edited or removed event", async () => {
    const last = walk().states.at(-1)!;
    const r = (await buildSampleReceipt(last, webCryptoSha256))!;
    const edited = { ...r, events: r.events.map((e) => (e.kind === "approved" ? { ...e, actor: "Alex Rivera" } : e)) };
    expect(await verifySampleReceipt(edited, webCryptoSha256)).toBe(false);
    const removed = { ...r, events: r.events.filter((e) => e.kind !== "refused") };
    expect(await verifySampleReceipt(removed, webCryptoSha256)).toBe(false);
  });
});

import { SCENARIOS, checkSampleReceipt, elapsedSeconds, formatElapsed, sampleEvidence, tamperedReceipt, type ScenarioId } from "../firstDeployTour";

function walkScenario(scenario: ScenarioId): { states: SandboxState[]; ids: string[] } {
  let s = seedState();
  const ids: string[] = [];
  const states: SandboxState[] = [];
  for (let i = 0; i < 16; i++) {
    const step = tourStep(s, scenario);
    ids.push(step.id);
    states.push(s);
    if (step.id === "done" || step.id === "off_path") break;
    s = step.running ? settle(s) : tourActions(s, (clock += 1000), scenario).reduce(sandboxReducer, s);
  }
  return { states, ids };
}

describe("scenarios", () => {
  it("bad release: the injected failure is caught in production and the previous version comes back", async () => {
    const { ids, states } = walkScenario("bad_release");
    expect(ids).toEqual(["staging", "staging", "request", "arm_failure", "second_person", "deploying", "done"]);
    const last = states.at(-1)!;
    expect(last.services.find((x) => x.id === "payments-api")!.deployed.production.version).toBe("v2.3.0");
    expect(last.audit.some((a) => a.kind === "auto_rollback")).toBe(true);
    const r = (await buildSampleReceipt(last, webCryptoSha256, "bad_release"))!;
    expect(r).toMatchObject({ scenario: "bad_release", outcome: "rolled_back", runningVersion: "v2.3.0", approvedBy: "Priya Shah" });
    expect(await verifySampleReceipt(r, webCryptoSha256)).toBe(true);
  });

  it("change freeze: production is refused while frozen, then ships once the freeze is lifted", async () => {
    const { ids, states } = walkScenario("change_freeze");
    expect(ids).toEqual(["freeze", "staging", "staging", "blocked", "lift_freeze", "request", "second_person", "deploying", "done"]);
    const last = states.at(-1)!;
    expect(last.audit.some((a) => a.kind === "refused" && a.code === "production_frozen")).toBe(true);
    expect(last.audit.some((a) => a.kind === "freeze_on" && a.actor === "priya")).toBe(true);
    const r = (await buildSampleReceipt(last, webCryptoSha256, "change_freeze"))!;
    expect(r).toMatchObject({ outcome: "deployed", runningVersion: "v2.4.0", requestedBy: "Alex Rivera", approvedBy: "Priya Shah" });
  });

  it("numbers each scenario's steps up to its total and offers a button only where one is needed", () => {
    for (const sc of SCENARIOS) {
      const steps = walkScenario(sc.id).states.map((s) => tourStep(s, sc.id));
      expect(steps.at(-1)!.id).toBe("done");
      expect(Math.max(...steps.map((x) => x.number))).toBe(sc.total);
      for (const x of steps) { expect(x.total).toBe(sc.total); expect(x.action === null).toBe(x.running || x.id === "done" || x.id === "off_path"); }
    }
  });

  it("has no receipt until the scenario's own end, even when another scenario's end was reached", async () => {
    const approved = walk().states.at(-1)!;
    expect(await buildSampleReceipt(approved, webCryptoSha256, "bad_release")).toBeNull();
    expect(tourStep(approved, "bad_release").id).toBe("off_path");
  });
});

describe("tamper check and evidence", () => {
  it("names the exact event a tampered copy breaks at, and the original still verifies", async () => {
    const r = (await buildSampleReceipt(walk().states.at(-1)!, webCryptoSha256))!;
    const t = tamperedReceipt(r);
    expect(t.change).toMatch(/Alex Rivera approved his own release/);
    expect(await checkSampleReceipt(t.receipt, webCryptoSha256)).toEqual({ ok: false, reason: "edited", seq: t.seq });
    expect(await checkSampleReceipt(r, webCryptoSha256)).toEqual({ ok: true, events: r.events.length });
  });

  it("maps each scenario's receipt to the controls it evidences", async () => {
    const shown = async (sc: ScenarioId) => {
      const r = (await buildSampleReceipt(walkScenario(sc).states.at(-1)!, webCryptoSha256, sc))!;
      return Object.fromEntries(sampleEvidence(r).map((e) => [e.id, e.shown]));
    };
    expect(await shown("two_person")).toEqual({ separation_of_duties: true, approval: true, staging_first: true, freeze: false, rollback: false, tamper_evident: true });
    expect(await shown("bad_release")).toMatchObject({ rollback: true, freeze: false, separation_of_duties: true });
    expect(await shown("change_freeze")).toMatchObject({ freeze: true, rollback: false });
  });

  it("times a run from its first event", () => {
    const last = walk().states.at(-1)!;
    const secs = elapsedSeconds(last, 0, true);
    expect(secs).toBeGreaterThan(0);
    expect(elapsedSeconds(seedState(), Date.now(), false)).toBe(0);
    expect(formatElapsed(83)).toBe("1:23");
  });
});
