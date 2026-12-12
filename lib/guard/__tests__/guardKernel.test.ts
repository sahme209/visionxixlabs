import { describe, expect, it } from "vitest";
import { coverageHoldGap, evaluateGuard, watchedBy, FIX_REASON_MIN_LENGTH, guardDecision, guardGateDecision, guardPolicyFor, withGuardTags, type GuardFacts } from "../guardKernel";

const now = new Date("2026-12-08T12:00:00Z");
const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);

const healthy: GuardFacts = {
  now, soakMinutes: 30, repositoryFullName: "acme/api",
  watch: [{ service: "API", repositoryFullName: "acme/api", enabledChecks: 2, rollbackMode: "rollback", verdict: "healthy" }],
  proof: [{ environment: "Staging", completedAt: minsAgo(45), watchVerdict: "healthy" }],
  burn: "none", incidents: [], staffedRotations: 1,
};
const rule = (f: GuardFacts, r: string) => evaluateGuard(f).rules.find((x) => x.rule === r)!;

describe("guardPolicyFor / withGuardTags", () => {
  it("is on only for production with the tag, and reads a sane soak", () => {
    expect(guardPolicyFor(["guard:strict"], "prod")).toEqual({ soakMinutes: 30, coverageHold: false });
    expect(guardPolicyFor(["guard:strict", "guard-soak:120"], "prod")).toEqual({ soakMinutes: 120, coverageHold: false });
    expect(guardPolicyFor(["guard:strict", "guard-soak:2"], "prod")).toEqual({ soakMinutes: 30, coverageHold: false });
    expect(guardPolicyFor(["guard:strict", "guard-coverage:on"], "prod")).toEqual({ soakMinutes: 30, coverageHold: true });
    expect(guardPolicyFor(["guard-coverage:on"], "prod")).toBeNull();
    expect(guardPolicyFor(["guard:strict"], "stage")).toBeNull();
    expect(guardPolicyFor(["slo:99.9"], "prod")).toBeNull();
    expect(guardPolicyFor(null, "prod")).toBeNull();
  });
  it("adds and removes only guard tags, keeping the rest in order", () => {
    expect(withGuardTags(["slo:99.9", "guard-soak:60"], { on: true, soakMinutes: 45 })).toEqual(["slo:99.9", "guard:strict", "guard-soak:45"]);
    expect(withGuardTags(["slo:99.9"], { on: true, soakMinutes: 30 })).toEqual(["slo:99.9", "guard:strict"]);
    expect(withGuardTags(["a", "guard:strict", "guard-soak:45", "b"], { on: false })).toEqual(["a", "b"]);
  });
});

describe("evaluateGuard", () => {
  it("is clear when every rule holds", () => {
    const r = evaluateGuard(healthy);
    expect(r.verdict).toBe("clear");
    expect(r.rules.map((x) => x.status)).toEqual(["met", "met", "met", "met"]);
  });

  it("watched: needs a service for this repository, an enabled check, and a mode that acts", () => {
    expect(rule({ ...healthy, watch: [] }, "watched").status).toBe("broken");
    expect(rule({ ...healthy, repositoryFullName: "acme/web" }, "watched").why).toContain("acme/web");
    expect(rule({ ...healthy, repositoryFullName: "ACME/API" }, "watched").status).toBe("met");
    expect(rule({ ...healthy, watch: [{ ...healthy.watch![0]!, enabledChecks: 0 }] }, "watched").why).toContain("no check switched on");
    expect(rule({ ...healthy, watch: [{ ...healthy.watch![0]!, rollbackMode: "off" }] }, "watched").why).toContain("tell nobody");
    expect(rule({ ...healthy, watch: null }, "watched").status).toBe("unknown");
  });

  it("watched: metric checks watch a release too, and the line says what watches it (round 18)", () => {
    const only = rule({ ...healthy, watch: [{ ...healthy.watch![0]!, enabledChecks: 0, enabledMetricChecks: 1 }] }, "watched");
    expect(only.status).toBe("met");
    expect(only.why).toBe("API is watched by 1 metric check and will act on a failing release.");
    expect(rule(healthy, "watched").why).toBe("API is watched by 2 address checks and will act on a failing release.");
    const none = rule({ ...healthy, watch: [{ ...healthy.watch![0]!, enabledChecks: 0, enabledMetricChecks: 0 }] }, "watched");
    expect(none.status).toBe("broken");
    expect(none.fix).toContain("metric check");
    expect(rule({ ...healthy, watch: [{ ...healthy.watch![0]!, enabledChecks: 0, hostingLinked: true }] }, "watched").fix).toBe("In Watch, press Add V19 Hosting checks: they need no setup.");
    expect(watchedBy([{ enabledChecks: 1 }, { enabledChecks: 2, enabledMetricChecks: 3 }])).toBe("3 address checks and 3 metric checks");
  });

  it("proven below: needs the soak time on a non-failing lower environment", () => {
    expect(rule({ ...healthy, proof: [] }, "proven_below").status).toBe("broken");
    const young = rule({ ...healthy, proof: [{ environment: "Staging", completedAt: minsAgo(12), watchVerdict: "healthy" }] }, "proven_below");
    expect(young.status).toBe("broken");
    expect(young.fix).toBe("Wait about 18 more minutes.");
    const failing = rule({ ...healthy, proof: [{ environment: "Staging", completedAt: minsAgo(90), watchVerdict: "failing" }] }, "proven_below");
    expect(failing.status).toBe("broken");
    expect(failing.why).toContain("failing this commit in Staging");
    // One environment failing, another soaked and fine: proven.
    expect(rule({ ...healthy, proof: [{ environment: "QA", completedAt: minsAgo(90), watchVerdict: "failing" }, { environment: "Staging", completedAt: minsAgo(40), watchVerdict: null }] }, "proven_below").status).toBe("met");
    expect(rule({ ...healthy, proof: null }, "proven_below").status).toBe("unknown");
    expect(rule({ ...healthy, proof: undefined }, "proven_below").status).toBe("not_applicable");
  });

  it("no fire: Watch failing, a fast or slow burn, or a serious open incident breaks it", () => {
    expect(rule({ ...healthy, watch: [{ ...healthy.watch![0]!, verdict: "failing" }] }, "no_fire").why).toContain("API is failing");
    expect(rule({ ...healthy, watch: [{ ...healthy.watch![0]!, verdict: "degraded" }] }, "no_fire").status).toBe("met");
    expect(rule({ ...healthy, burn: { fast: ["checkout"], slow: [] } }, "no_fire").why).toContain("14.4x");
    expect(rule({ ...healthy, burn: { fast: [], slow: ["checkout"] } }, "no_fire").why).toContain("six hours");
    expect(rule({ ...healthy, incidents: [{ title: "Payments down", severity: "critical" }] }, "no_fire").why).toContain("Payments down");
    expect(rule({ ...healthy, burn: null }, "no_fire").status).toBe("unknown");
    expect(rule({ ...healthy, incidents: null }, "no_fire").status).toBe("unknown");
  });

  it("someone on call: needs a staffed rotation", () => {
    expect(rule({ ...healthy, staffedRotations: 0 }, "someone_on_call").status).toBe("broken");
    expect(rule({ ...healthy, staffedRotations: null }, "someone_on_call").status).toBe("unknown");
  });

  it("the environment view has no deploy in hand and judges every service", () => {
    const r = evaluateGuard({ ...healthy, repositoryFullName: null, proof: undefined, watch: [...healthy.watch!, { service: "Web", repositoryFullName: "acme/web", enabledChecks: 0, rollbackMode: "notify", verdict: "unknown" }] });
    expect(r.rules.find((x) => x.rule === "proven_below")!.status).toBe("not_applicable");
    expect(r.rules.find((x) => x.rule === "watched")!.why).toContain("Web");
    expect(r.verdict).toBe("blocked");
  });
});

describe("guardDecision", () => {
  const fire: GuardFacts = { ...healthy, burn: { fast: ["api"], slow: [] } };
  const reason = "Fixes the null pointer in checkout totals (PR 1290)";
  it("lets a clear deploy through", () => {
    expect(guardDecision(evaluateGuard(healthy), "")).toEqual({ ok: true, fixForward: false });
  });
  it("asks for a fix-forward reason when production is the only problem, and accepts one", () => {
    const d = guardDecision(evaluateGuard(fire), "");
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.error).toBe("guard_fix_reason_required");
    expect(guardDecision(evaluateGuard(fire), "x".repeat(FIX_REASON_MIN_LENGTH - 1)).ok).toBe(false);
    expect(guardDecision(evaluateGuard(fire), reason)).toEqual({ ok: true, fixForward: true });
  });
  it("a reason never covers another broken rule", () => {
    const d = guardDecision(evaluateGuard({ ...fire, proof: [] }), reason);
    expect(d.ok).toBe(false);
    if (!d.ok) { expect(d.error).toBe("guard_rules_broken"); expect(d.rules.map((r) => r.rule)).toEqual(["proven_below", "no_fire"]); }
  });
  it("no report at all holds the deploy", () => {
    expect(guardGateDecision(null, reason)).toMatchObject({ ok: false, error: "guard_unavailable" });
    expect(guardGateDecision(evaluateGuard(healthy), "")).toEqual({ ok: true, fixForward: false });
  });
  it("unknown holds the deploy, even with a reason", () => {
    const d = guardDecision(evaluateGuard({ ...healthy, staffedRotations: null }), reason);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.error).toBe("guard_unavailable");
  });
});

describe("withDefaultSlo", () => {
  it("adds a 99.9% target only when the environment has none", async () => {
    const { withDefaultSlo, GUARD_DEFAULT_SLO_TAG } = await import("../guardKernel");
    expect(withDefaultSlo(["guard:strict"])).toEqual({ tags: ["guard:strict", GUARD_DEFAULT_SLO_TAG], added: true });
    expect(withDefaultSlo(["slo:99.5", "guard:strict"])).toEqual({ tags: ["slo:99.5", "guard:strict"], added: false });
  });

  it("round 3: the guard for agents and other tools holds a fire, refuses missing setup and takes the approver's note as the fix", async () => {
    const { gatewayGuardStep } = await import("../guardKernel");
    const rule = (r: string, status: string) => ({ rule: r, status, why: `${r} is ${status}.`, fix: null }) as never;
    const report = (...rules: never[]) => ({ verdict: "blocked" as const, rules });
    const fire = report(rule("watched", "met"), rule("proven_below", "not_applicable"), rule("no_fire", "broken"), rule("someone_on_call", "met"));
    expect(gatewayGuardStep(fire, null)).toMatchObject({ proceed: false, reason: "production_guard_holds", message: expect.stringMatching(/approval note/) });
    expect(gatewayGuardStep(fire, "x".repeat(FIX_REASON_MIN_LENGTH))).toEqual({ proceed: true, fixForward: true });
    expect(gatewayGuardStep(report(rule("watched", "broken"), rule("no_fire", "broken")), "x".repeat(40))).toMatchObject({ proceed: false, reason: "production_guard_refuses" });
    expect(gatewayGuardStep(report(rule("someone_on_call", "unknown")), null)).toMatchObject({ proceed: false, reason: "production_guard_holds" });
    expect(gatewayGuardStep(null, "x".repeat(40))).toMatchObject({ proceed: false, reason: "production_guard_holds" });
    expect(gatewayGuardStep({ verdict: "clear", rules: [rule("watched", "met"), rule("proven_below", "not_applicable")] }, null)).toEqual({ proceed: true, fixForward: false });
  });
});

describe("coverage hold (round 12)", () => {
  const H = 3_600_000;
  const gap = (kind: "nobody" | "no_policy", fromH: number, untilH: number) => ({ kind, from: new Date(now.getTime() + fromH * H), until: new Date(now.getTime() + untilH * H) });
  const onCall = (f: Partial<GuardFacts>) => evaluateGuard({ ...healthy, ...f }).rules.find((r) => r.rule === "someone_on_call")!;

  it("off by default: the rule only counts staffed rotations", () => {
    expect(onCall({}).status).toBe("met");
    expect(onCall({}).why).not.toContain("hours");
  });
  it("on and clear: met, saying how far it looked", () => {
    expect(onCall({ coverageGaps: [] })).toMatchObject({ status: "met", why: expect.stringContaining("next 24 hours") });
    expect(onCall({ coverageGaps: [gap("nobody", 30, 40)] }).status).toBe("met");
  });
  it("on and unreadable: unknown, so the deploy waits", () => {
    expect(onCall({ coverageGaps: null }).status).toBe("unknown");
    expect(guardDecision(evaluateGuard({ ...healthy, coverageGaps: null }), "x".repeat(40)).ok).toBe(false);
  });
  it("a gap now or within a day breaks the rule, and a fix reason doesn't get past it", () => {
    const now0 = onCall({ coverageGaps: [gap("nobody", -1, 3)] });
    expect(now0).toMatchObject({ status: "broken", why: expect.stringContaining("right now") });
    expect(onCall({ coverageGaps: [gap("nobody", 5, 13)] }).why).toBe("A critical or high page would reach nobody in 5 hours, for about 8 hours.");
    expect(onCall({ coverageGaps: [gap("no_policy", -100, 400)] }).why).toContain("No escalation policy");
    const d = guardDecision(evaluateGuard({ ...healthy, coverageGaps: [gap("nobody", 1, 2)] }), "x".repeat(40));
    expect(d).toMatchObject({ ok: false, error: "guard_rules_broken" });
  });
  it("coverageHoldGap ignores ended, far-off and late stretches and picks the soonest", () => {
    expect(coverageHoldGap([gap("nobody", -5, -1)], now)).toBeNull();
    expect(coverageHoldGap([{ kind: "late", from: now, until: new Date(now.getTime() + H) }], now)).toBeNull();
    expect(coverageHoldGap([gap("nobody", 10, 12), gap("nobody", 2, 3)], now)?.from).toEqual(new Date(now.getTime() + 2 * H));
  });
  it("withGuardTags keeps, sets and clears the coverage hold", () => {
    expect(withGuardTags(["guard:strict", "guard-coverage:on"], { on: true, soakMinutes: 45 })).toEqual(["guard:strict", "guard-soak:45", "guard-coverage:on"]);
    expect(withGuardTags(["guard:strict", "guard-coverage:on"], { on: true, soakMinutes: 30, coverageHold: false })).toEqual(["guard:strict"]);
    expect(withGuardTags(["guard:strict"], { on: true, soakMinutes: 30, coverageHold: true })).toEqual(["guard:strict", "guard-coverage:on"]);
    expect(withGuardTags(["x", "guard:strict", "guard-coverage:on"], { on: false })).toEqual(["x"]);
  });
});

describe("guard preview (round 13)", () => {
  const rule = (r: string, status: string, why = "Why.") => ({ rule: r, status, why, fix: null }) as any;
  const report = (rules: any[]) => ({ rules, verdict: "clear" as const });
  it("names what would hold deploys if switched on now", async () => {
    const { guardPreviewLine, guardPreviewVerdict } = await import("../guardKernel");
    const r = report([rule("watched", "broken", "No V19 Watch service watches this environment."), rule("proven_below", "not_applicable"), rule("no_fire", "met"), rule("someone_on_call", "unknown")]);
    expect(guardPreviewVerdict(r, "switch_on")).toBe("blocked");
    expect(guardPreviewLine(r, "switch_on")).toBe("If you switch the guard on now, deploys here would be held. Every release is watched: No V19 Watch service watches this environment.");
  });
  it("says wait when only unknown, and could go out when clear", async () => {
    const { guardPreviewLine, guardPreviewVerdict } = await import("../guardKernel");
    const u = report([rule("watched", "met"), rule("no_fire", "unknown"), rule("someone_on_call", "met")]);
    expect(guardPreviewVerdict(u, "switch_on")).toBe("unknown");
    expect(guardPreviewLine(u, "switch_on")).toContain("would wait until V19 can check: never deploy into a fire.");
    const c = report([rule("watched", "met"), rule("someone_on_call", "met")]);
    expect(guardPreviewLine(c, "switch_on")).toContain("could go out. Each deploy is still checked when it starts");
  });
  it("the coverage hold preview only looks at On-call", async () => {
    const { guardPreviewLine, guardPreviewVerdict } = await import("../guardKernel");
    const r = report([rule("watched", "broken"), rule("someone_on_call", "met")]);
    expect(guardPreviewVerdict(r, "coverage_hold")).toBe("clear");
    expect(guardPreviewLine(r, "coverage_hold")).toBe("If deploys wait for On-call gaps now, deploys here could still go out: a critical or high page would reach someone for the next 24 hours.");
  });
});
