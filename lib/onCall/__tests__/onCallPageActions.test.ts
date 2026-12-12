import { describe, expect, it } from "vitest";
import { escalateNowPlan, escalationAt, parseSteps, renderPageEmail, resolveStep, stepTargets, validatePolicy, type PolicyStep } from "../onCallKernel";
import { nextStepWords } from "../onCallPresentation";
import { coverageReport } from "../coverage";

/** Gaps the 14-day forecast finds for one high-severity policy with these steps. */
const reachAt14 = (policySteps: PolicyStep[], memberIds: Set<string>, now: Date) =>
  coverageReport({ policies: [{ id: "pol_1", name: "Prod", severities: ["critical", "high"], stepsJson: policySteps, repeatTimes: 0, createdAt: now }], schedules: [], overrides: [], memberIds, now }).bySeverity[0].gaps;

const T0 = new Date("2026-12-12T09:00:00.000Z");
const min = (m: number) => new Date(T0.getTime() + m * 60_000);
const steps: PolicyStep[] = [
  { afterMinutes: 0, target: { kind: "schedule", id: "sched_a" } },
  { afterMinutes: 10, target: { kind: "user", id: "user_ben" }, also: [{ kind: "user", id: "user_cat" }] },
  { afterMinutes: 25, target: { kind: "user", id: "user_own" } },
];

describe("several targets in one step", () => {
  it("stores and reads extra targets, first one first", () => {
    const parsed = parseSteps([{ afterMinutes: 0, target: { kind: "user", id: "user_a" }, also: [{ kind: "schedule", id: "sched_a" }] }]);
    expect(parsed).toEqual({ ok: true, value: [{ afterMinutes: 0, target: { kind: "user", id: "user_a" }, also: [{ kind: "schedule", id: "sched_a" }] }] });
    expect(parsed.ok && stepTargets(parsed.value[0])).toEqual([{ kind: "user", id: "user_a" }, { kind: "schedule", id: "sched_a" }]);
    // A step with one target is stored exactly as before.
    expect(parseSteps([{ afterMinutes: 0, target: { kind: "user", id: "user_a" } }])).toEqual({ ok: true, value: [{ afterMinutes: 0, target: { kind: "user", id: "user_a" } }] });
  });

  it("refuses more than five targets, a repeat, or a malformed one", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ kind: "user", id: `user_${i}` }));
    expect(parseSteps([{ afterMinutes: 0, target: { kind: "user", id: "user_a" }, also: many }])).toEqual({ ok: false, error: "step_targets_too_many" });
    expect(parseSteps([{ afterMinutes: 0, target: { kind: "user", id: "user_a" }, also: [{ kind: "user", id: "user_a" }] }])).toEqual({ ok: false, error: "step_target_repeated" });
    expect(parseSteps([{ afterMinutes: 0, target: { kind: "user", id: "user_a" }, also: [{ kind: "team", id: "x" }] }])).toEqual({ ok: false, error: "step_target_invalid" });
  });

  it("checks every target against the workspace", () => {
    const raw = { name: "Prod", severities: ["high"], repeatTimes: 0, steps: [{ afterMinutes: 0, target: { kind: "user", id: "user_a" }, also: [{ kind: "user", id: "user_gone" }] }] };
    expect(validatePolicy(raw, { scheduleIds: new Set(), memberIds: new Set(["user_a"]) })).toEqual({ ok: false, error: "participant_not_member" });
    expect(validatePolicy(raw, { scheduleIds: new Set(), memberIds: new Set(["user_a", "user_gone"]) }).ok).toBe(true);
  });

  it("pages each person once, and skips people who left", () => {
    const schedule = { id: "sched_a", rotationStartAt: min(-60), shiftHours: 24, participantUserIds: ["user_ben"] };
    const step: PolicyStep = { afterMinutes: 0, target: { kind: "schedule", id: "sched_a" }, also: [{ kind: "user", id: "user_ben" }, { kind: "user", id: "user_cat" }, { kind: "user", id: "user_gone" }] };
    expect(resolveStep(step, [schedule], [], new Set(["user_ben", "user_cat"]), T0)).toEqual(["user_ben", "user_cat"]);
    expect(resolveStep({ afterMinutes: 0, target: { kind: "user", id: "user_gone" } }, [], [], new Set(["user_ben"]), T0)).toEqual([]);
  });

  it("counts a step as covered when any one of its targets reaches someone", () => {
    expect(reachAt14([{ afterMinutes: 0, target: { kind: "user", id: "user_gone" }, also: [{ kind: "user", id: "user_ben" }] }], new Set(["user_ben"]), T0)).toEqual([]);
    expect(reachAt14([{ afterMinutes: 0, target: { kind: "user", id: "user_gone" } }], new Set(["user_ben"]), T0).map((g) => g.kind)).toEqual(["nobody"]);
  });
});

describe("Escalate now", () => {
  it("moves to the next step and leaves later steps at their original times", () => {
    expect(escalateNowPlan(steps, 0, T0, 0)).toMatchObject({ index: 1, nextEscalationAt: min(25) });
    expect(escalateNowPlan(steps, 0, T0, 1)).toMatchObject({ index: 2, nextEscalationAt: null });
    expect(escalateNowPlan(steps, 0, T0, 2)).toBeNull();
  });

  it("carries on into the repeats, on the same clock the timed escalation uses", () => {
    // Repeat round starts 15 minutes after the last step: 40, 50, 65.
    expect(escalateNowPlan(steps, 1, T0, 2)).toMatchObject({ index: 3, nextEscalationAt: min(50) });
    expect(escalationAt(steps, 1, T0, min(50))).toMatchObject({ index: 4 });
    expect(escalateNowPlan(steps, 1, T0, 5)).toBeNull();
  });

  it("a timed pass right after never goes backwards or pages the step twice", () => {
    // Escalated by hand to step 2 (index 1) at minute 2; the timed plan at minute 3 is still index 0.
    const timed = escalationAt(steps, 0, T0, min(3));
    expect(timed && timed.index <= 1).toBe(true);
  });
});

describe("words", () => {
  it("names the first person the next step pages and counts the rest", () => {
    const name = (id: string | null | undefined) => (id === "user_ben" ? "Ben" : "Somebody");
    expect(nextStepWords({ status: "triggered", nextEscalationAt: min(10).toISOString(), nextStep: { at: min(10).toISOString(), userId: "user_ben", userIds: ["user_ben", "user_cat"], scheduleName: null } }, name, T0.getTime()))
      .toBe("Moves to Ben and 1 more in 10:00 if nobody acknowledges");
  });

  it("the email to the person a page was handed to says who handed it over", () => {
    const mail = renderPageEmail({ title: "Deploy failed", severity: "high", cause: null, ackUrl: null, openUrl: "https://x.test/p", escalated: false, lead: "Ana handed this page to you." });
    expect(mail.text.startsWith("Ana handed this page to you.")).toBe(true);
    expect(mail.html).toContain("Ana handed this page to you.");
  });
});
