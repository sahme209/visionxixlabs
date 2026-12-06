import { describe, expect, it } from "vitest";
import { decideEscalationStep } from "@/lib/incidents/escalationPolicyEngine";
import {
  escalationAt, issueAckToken, onCallAt, parseSteps, policyFor, renderPageEmail, resolveTarget, rotationAt, upcomingShifts,
  validateOverride, validatePolicy, validateSchedule, verifyAckToken, type ScheduleShape,
} from "../onCallKernel";

const T0 = new Date("2026-12-07T09:00:00Z");
const hours = (h: number) => new Date(T0.getTime() + h * 3_600_000);
const weekly: ScheduleShape = { id: "sch_a", rotationStartAt: T0, shiftHours: 168, participantUserIds: ["ana", "ben", "cy"] };
const members = new Set(["ana", "ben", "cy", "dee"]);

describe("rotation", () => {
  it("hands over every shift in participant order and wraps around", () => {
    expect(rotationAt(weekly, hours(1)).userId).toBe("ana");
    expect(rotationAt(weekly, hours(168)).userId).toBe("ben");
    expect(rotationAt(weekly, hours(336 + 5)).userId).toBe("cy");
    expect(rotationAt(weekly, hours(504)).userId).toBe("ana");
    const now = rotationAt(weekly, hours(170));
    expect(now.from).toEqual(hours(168));
    expect(now.until).toEqual(hours(336));
  });

  it("names nobody before the rotation starts or when it is empty", () => {
    expect(rotationAt(weekly, hours(-1))).toMatchObject({ userId: null, source: "not_started", until: T0 });
    expect(rotationAt({ ...weekly, participantUserIds: [] }, hours(1))).toMatchObject({ userId: null, source: "nobody" });
  });

  it("lets an override win, newest first, only inside its window", () => {
    const overrides = [
      { scheduleId: "sch_a", userId: "dee", startsAt: hours(10), endsAt: hours(20), createdAt: hours(-5) },
      { scheduleId: "sch_a", userId: "cy", startsAt: hours(15), endsAt: hours(18), createdAt: hours(-1) },
      { scheduleId: "other", userId: "ben", startsAt: hours(0), endsAt: hours(100) },
    ];
    expect(onCallAt(weekly, overrides, hours(9)).userId).toBe("ana");
    expect(onCallAt(weekly, overrides, hours(12))).toMatchObject({ userId: "dee", source: "override", until: hours(20) });
    expect(onCallAt(weekly, overrides, hours(16)).userId).toBe("cy");
    expect(onCallAt(weekly, overrides, hours(20)).userId).toBe("ana");
  });

  it("lists the shifts after the current one", () => {
    expect(upcomingShifts(weekly, hours(1), 3).map((s) => s.userId)).toEqual(["ben", "cy", "ana"]);
    expect(upcomingShifts(weekly, hours(-10), 1)[0]).toMatchObject({ userId: "ana", from: T0 });
  });
});

describe("escalation", () => {
  const steps = [
    { afterMinutes: 0, target: { kind: "schedule" as const, id: "sch_a" } },
    { afterMinutes: 10, target: { kind: "user" as const, id: "dee" } },
  ];

  it("pages step 1 right away, step 2 after its delay, then stops", () => {
    expect(escalationAt(steps, 0, T0, T0)).toMatchObject({ index: 0, nextEscalationAt: new Date(T0.getTime() + 10 * 60_000) });
    expect(escalationAt(steps, 0, T0, new Date(T0.getTime() + 11 * 60_000))).toMatchObject({ index: 1, nextEscalationAt: null });
  });

  it("repeats the whole policy 15 minutes after its last step", () => {
    const decision = decideEscalationStep({ stepOffsetsMinutes: [0, 10], repeatTimes: 1, ageMinutes: 25, repeatGapMinutes: 15 });
    expect(decision).toEqual({ index: 2, nextAtMinutes: 35 });
    expect(decideEscalationStep({ stepOffsetsMinutes: [0, 10], repeatTimes: 1, ageMinutes: 40 })).toEqual({ index: 3, nextAtMinutes: null });
    expect(escalationAt(steps, 1, T0, new Date(T0.getTime() + 26 * 60_000))?.step.target.id).toBe("sch_a");
  });

  it("resolves a schedule step to whoever is on call, and refuses non-members", () => {
    expect(resolveTarget(steps[0].target, [weekly], [], members, hours(1))).toBe("ana");
    expect(resolveTarget(steps[1].target, [weekly], [], members, hours(1))).toBe("dee");
    expect(resolveTarget({ kind: "user", id: "gone" }, [weekly], [], members, hours(1))).toBeNull();
    expect(resolveTarget(steps[0].target, [weekly], [], new Set(["ben"]), hours(1))).toBeNull();
    expect(resolveTarget({ kind: "schedule", id: "missing" }, [weekly], [], members, hours(1))).toBeNull();
  });

  it("picks the oldest policy that pages for the severity", () => {
    const policies = [
      { id: "b", severities: ["critical"], createdAt: hours(2) },
      { id: "a", severities: ["high", "critical"], createdAt: hours(1) },
    ];
    expect(policyFor(policies, "critical")?.id).toBe("a");
    expect(policyFor(policies, "low")).toBeNull();
  });
});

describe("validation", () => {
  it("accepts a sensible schedule and refuses mistakes", () => {
    const ok = validateSchedule({ name: "  Platform  ", timeZone: "America/New_York", rotationStartAt: T0.toISOString(), shiftHours: 168, participantUserIds: ["ana", "ben"] }, members);
    expect(ok).toMatchObject({ ok: true, value: { name: "Platform", shiftHours: 168 } });
    expect(validateSchedule({ name: "x", rotationStartAt: T0.toISOString(), shiftHours: 5, participantUserIds: ["ana"] }, members)).toEqual({ ok: false, error: "shift_length_invalid" });
    expect(validateSchedule({ name: "x", timeZone: "Mars/Base", rotationStartAt: T0.toISOString(), shiftHours: 24, participantUserIds: ["ana"] }, members)).toEqual({ ok: false, error: "time_zone_invalid" });
    expect(validateSchedule({ name: "x", rotationStartAt: T0.toISOString(), shiftHours: 24, participantUserIds: ["stranger"] }, members)).toEqual({ ok: false, error: "participant_not_member" });
    expect(validateSchedule({ name: "x", rotationStartAt: T0.toISOString(), shiftHours: 24, participantUserIds: ["ana", "ana"] }, members)).toEqual({ ok: false, error: "participant_repeated" });
    expect(validateSchedule({ name: "x", rotationStartAt: T0.toISOString(), shiftHours: 24, participantUserIds: [] }, members)).toEqual({ ok: false, error: "participants_required" });
  });

  it("checks override windows", () => {
    expect(validateOverride({ scheduleId: "sch_a", userId: "dee", startsAt: hours(1).toISOString(), endsAt: hours(5).toISOString() }, members, T0).ok).toBe(true);
    expect(validateOverride({ scheduleId: "sch_a", userId: "dee", startsAt: hours(5).toISOString(), endsAt: hours(1).toISOString() }, members, T0)).toEqual({ ok: false, error: "window_invalid" });
    expect(validateOverride({ scheduleId: "sch_a", userId: "dee", startsAt: hours(-9).toISOString(), endsAt: hours(-1).toISOString() }, members, T0)).toEqual({ ok: false, error: "window_in_past" });
    expect(validateOverride({ scheduleId: "sch_a", userId: "dee", startsAt: hours(0).toISOString(), endsAt: hours(24 * 40).toISOString() }, members, T0)).toEqual({ ok: false, error: "window_too_long" });
  });

  it("requires the first step to be immediate and delays to increase", () => {
    const known = { scheduleIds: new Set(["sch_a"]), memberIds: members };
    const base = { name: "Prod", severities: ["critical", "high"], repeatTimes: 1 };
    const good = validatePolicy({ ...base, steps: [{ afterMinutes: 0, target: { kind: "schedule", id: "sch_a" } }, { afterMinutes: 15, target: { kind: "user", id: "dee" } }] }, known);
    expect(good).toMatchObject({ ok: true, value: { severities: ["high", "critical"] } });
    expect(validatePolicy({ ...base, steps: [{ afterMinutes: 5, target: { kind: "schedule", id: "sch_a" } }] }, known)).toEqual({ ok: false, error: "first_step_not_immediate" });
    expect(validatePolicy({ ...base, steps: [{ afterMinutes: 0, target: { kind: "schedule", id: "sch_a" } }, { afterMinutes: 0, target: { kind: "user", id: "dee" } }] }, known)).toEqual({ ok: false, error: "step_delays_not_increasing" });
    expect(validatePolicy({ ...base, steps: [{ afterMinutes: 0, target: { kind: "schedule", id: "gone" } }] }, known)).toEqual({ ok: false, error: "step_schedule_unknown" });
    expect(validatePolicy({ ...base, severities: ["urgent"], steps: [] }, known)).toEqual({ ok: false, error: "severities_required" });
    expect(validatePolicy({ ...base, repeatTimes: 4, steps: [] }, known)).toEqual({ ok: false, error: "repeat_invalid" });
    expect(parseSteps("not json").ok).toBe(false);
  });
});

describe("acknowledge links and emails", () => {
  const secret = "s".repeat(32);

  it("acknowledges one page as one person until the link expires", () => {
    const token = issueAckToken(secret, "page_1", "ana", T0);
    expect(verifyAckToken(secret, token, hours(1))).toEqual({ pageId: "page_1", userId: "ana" });
    expect(verifyAckToken(secret, token, hours(25))).toBeNull();
    expect(verifyAckToken("t".repeat(32), token, hours(1))).toBeNull();
    const [body] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ p: "page_2", u: "ana", exp: hours(5).getTime() })).toString("base64url");
    expect(verifyAckToken(secret, `${forged}.${token.split(".")[1]}`, hours(1))).toBeNull();
    expect(body.length).toBeGreaterThan(10);
  });

  it("names the linked change and escapes what it shows", () => {
    const email = renderPageEmail({
      title: "Deployment to Production failed <script>", severity: "high", summary: null, escalated: true,
      cause: { label: "Deploy of acme/api@main (abc123) to Production by Ana", pullRequestUrl: "https://github.com/acme/api/pull/7", workflowUrl: "javascript:alert(1)" },
      ackUrl: "https://visionxixlabs.com/on-call/ack?t=x", openUrl: "https://visionxixlabs.com/control/on-call?page=p",
    });
    expect(email.subject).toBe("[V19 On-call] HIGH: Deployment to Production failed <script>");
    expect(email.text).toContain("Linked change: Deploy of acme/api@main (abc123) to Production by Ana");
    expect(email.text).toContain("Pull request: https://github.com/acme/api/pull/7");
    expect(email.text).not.toContain("javascript:");
    expect(email.text).toContain("Nobody acknowledged this page yet");
    expect(email.html).not.toContain("<script>");
  });
});
