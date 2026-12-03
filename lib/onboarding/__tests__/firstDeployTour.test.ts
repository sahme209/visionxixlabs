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
    const steps = states.map(tourStep);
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
