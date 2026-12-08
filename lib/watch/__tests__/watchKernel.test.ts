import { describe, expect, it } from "vitest";
import {
  addressAllowed, checkDue, checkUrlOk, componentStatus, hourVerdictsFromCounts, hourlyVerdicts, judgeProbe, releaseHealth, triggerDecision, validateCheck, validateService, validateStatusPage, worstVerdict,
  type ProbeSample,
} from "../watchKernel";

const t0 = new Date("2026-12-06T12:00:00Z");
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
const run = (min: number, ok: boolean, latencyMs = 100, checkId = "c1"): ProbeSample => ({ at: at(min), checkId, ok, latencyMs });

describe("settings", () => {
  it("accepts a service and defaults to notify within 30 minutes", () => {
    const r = validateService({ name: " Checkout API ", environmentId: "env_1", repositoryFullName: "acme/checkout" });
    expect(r).toEqual({ ok: true, value: { name: "Checkout API", environmentId: "env_1", repositoryFullName: "acme/checkout", hostingAppId: null, rollbackMode: "notify", windowMinutes: 30 } });
  });
  it("refuses bad services", () => {
    expect(validateService({ name: "", environmentId: "e", repositoryFullName: "a/b" })).toEqual({ ok: false, error: "name_invalid" });
    expect(validateService({ name: "x", environmentId: "e", repositoryFullName: "nope" })).toEqual({ ok: false, error: "repository_invalid" });
    expect(validateService({ name: "x", environmentId: "e", repositoryFullName: "a/b", rollbackMode: "always" })).toEqual({ ok: false, error: "rollback_mode_invalid" });
    expect(validateService({ name: "x", environmentId: "e", repositoryFullName: "a/b", windowMinutes: 5 })).toEqual({ ok: false, error: "window_invalid" });
    expect(validateService({ name: "x", environmentId: "e", repositoryFullName: "a/b", hostingAppId: "../x" })).toEqual({ ok: false, error: "hosting_app_invalid" });
  });

  it("allows only HTTPS to public hosts on the standard port", () => {
    expect(checkUrlOk("https://checkout.acme.com/health")).toBe(true);
    for (const bad of ["http://acme.com", "https://localhost/", "https://10.0.0.5/", "https://169.254.169.254/latest", "https://[::1]/", "https://a:b@acme.com/", "https://acme.com:8443/", "https://db.internal/", "https://printer.local/", "notaurl"]) expect(checkUrlOk(bad)).toBe(false);
  });
  it("refuses a run when any resolved address is private", () => {
    expect(addressAllowed(["93.184.216.34"])).toBe(true);
    expect(addressAllowed(["93.184.216.34", "127.0.0.1"])).toBe(false);
    expect(addressAllowed(["::ffff:10.0.0.1"])).toBe(false);
    expect(addressAllowed([])).toBe(false);
  });
  it("validates checks", () => {
    expect(validateCheck({ name: "Health", url: "https://acme.com/health" })).toMatchObject({ ok: true, value: { method: "GET", expectStatusMin: 200, expectStatusMax: 399, mustContain: null, timeoutMs: 5000, intervalMinutes: 5 } });
    expect(validateCheck({ name: "Health", url: "https://acme.com", method: "HEAD", mustContain: "ok" })).toEqual({ ok: false, error: "must_contain_invalid" });
    expect(validateCheck({ name: "Health", url: "https://acme.com", expectStatusMin: 500, expectStatusMax: 200 })).toEqual({ ok: false, error: "status_range_invalid" });
    expect(validateCheck({ name: "Health", url: "https://acme.com", intervalMinutes: 1 })).toEqual({ ok: false, error: "interval_invalid" });
    expect(validateCheck({ name: "Health", url: "https://acme.com", timeoutMs: 30_000 })).toEqual({ ok: false, error: "timeout_invalid" });
  });
  it("knows when a check is due", () => {
    expect(checkDue({ enabled: true, lastRunAt: null, intervalMinutes: 5 }, t0)).toBe(true);
    expect(checkDue({ enabled: true, lastRunAt: at(-4), intervalMinutes: 5 }, t0)).toBe(true);
    expect(checkDue({ enabled: true, lastRunAt: at(-3), intervalMinutes: 5 }, t0)).toBe(false);
    expect(checkDue({ enabled: false, lastRunAt: null, intervalMinutes: 5 }, t0)).toBe(false);
  });
});

describe("judging one run", () => {
  const check = { expectStatusMin: 200, expectStatusMax: 299, mustContain: "ok" };
  it("passes on the expected status and text", () => expect(judgeProbe(check, { kind: "response", status: 200, latencyMs: 87.4, body: '{"status":"ok"}' })).toEqual({ ok: true, statusCode: 200, latencyMs: 87, failure: null }));
  it("fails on status, missing text or transport errors", () => {
    expect(judgeProbe(check, { kind: "response", status: 503, latencyMs: 10, body: "ok" }).failure).toBe("unexpected_status");
    expect(judgeProbe(check, { kind: "response", status: 200, latencyMs: 10, body: "down" }).failure).toBe("missing_text");
    expect(judgeProbe(check, { kind: "error", failure: "blocked_address", latencyMs: null })).toEqual({ ok: false, statusCode: null, latencyMs: null, failure: "blocked_address" });
  });
});

describe("release health", () => {
  it("is unknown with too little data, never healthy", () => {
    expect(releaseHealth({ probes: [run(1, true)], baselineProbes: [], traffic: null, baselineTraffic: null }).verdict).toBe("unknown");
    expect(releaseHealth({ probes: [], baselineProbes: [], traffic: { requests: 10, errors: 0, p95Ms: 50 }, baselineTraffic: null }).verdict).toBe("unknown");
  });
  it("is healthy when every run passes", () => {
    const h = releaseHealth({ probes: [run(1, true), run(6, true), run(11, true)], baselineProbes: [run(-20, true)], traffic: null, baselineTraffic: null });
    expect(h.verdict).toBe("healthy");
    expect(h.probes).toEqual({ runs: 3, failed: 0, p95Ms: 100 });
  });
  it("fails when a check failed its last two runs", () => {
    const h = releaseHealth({ probes: [run(1, true), run(6, true), run(11, true), run(16, false), run(21, false)], baselineProbes: [], traffic: null, baselineTraffic: null });
    expect(h.verdict).toBe("failing");
    expect(h.reasons[0]).toBe("1 check has failed the last two runs.");
  });
  it("is degraded on a single failure", () => {
    expect(releaseHealth({ probes: [run(1, true), run(6, false), run(11, true)], baselineProbes: [], traffic: null, baselineTraffic: null }).verdict).toBe("degraded");
  });
  it("fails on a 5xx jump in real traffic, compared with the release before", () => {
    const h = releaseHealth({ probes: [], baselineProbes: [], traffic: { requests: 1000, errors: 80, p95Ms: 200 }, baselineTraffic: { requests: 1000, errors: 5, p95Ms: 200 } });
    expect(h.verdict).toBe("failing");
    expect(h.reasons[0]).toContain("8% of requests returned server errors (80 of 1000), up from 0.5%");
  });
  it("does not blame the release when errors were already that high", () => {
    expect(releaseHealth({ probes: [], baselineProbes: [], traffic: { requests: 1000, errors: 80, p95Ms: 200 }, baselineTraffic: { requests: 1000, errors: 70, p95Ms: 200 } }).verdict).toBe("healthy");
  });
  it("marks slower releases degraded only", () => {
    const h = releaseHealth({ probes: [run(1, true, 900), run(6, true, 950)], baselineProbes: [run(-30, true, 200), run(-25, true, 210)], traffic: null, baselineTraffic: null });
    expect(h.verdict).toBe("degraded");
    expect(h.reasons[0]).toBe("Checks got slower: p95 950 ms, was 210 ms.");
  });
});

describe("acting on a failing release", () => {
  const base = { verdict: "failing" as const, mode: "rollback" as const, windowMinutes: 30, liveSince: at(-10), alreadyActed: false, now: t0 };
  it("rolls back a new failing release once", () => {
    expect(triggerDecision(base)).toEqual({ action: "rollback" });
    expect(triggerDecision({ ...base, alreadyActed: true })).toEqual({ action: "none", why: "already_acted" });
  });
  it("stays out of old releases, healthy ones and mode off", () => {
    expect(triggerDecision({ ...base, liveSince: at(-31) })).toEqual({ action: "none", why: "outside_window" });
    expect(triggerDecision({ ...base, verdict: "degraded" })).toEqual({ action: "none", why: "healthy" });
    expect(triggerDecision({ ...base, mode: "off" })).toEqual({ action: "none", why: "mode_off" });
    expect(triggerDecision({ ...base, liveSince: null })).toEqual({ action: "none", why: "no_release" });
    expect(triggerDecision({ ...base, mode: "notify" })).toEqual({ action: "notify" });
  });
});

describe("signal and status pages", () => {
  it("ranks verdicts worst first", () => {
    expect(worstVerdict(["healthy", "degraded"])).toBe("degraded");
    expect(worstVerdict(["unknown", "healthy"])).toBe("unknown");
    expect(worstVerdict(["healthy", "failing", "degraded"])).toBe("failing");
    expect(worstVerdict([])).toBe("unknown");
    expect(componentStatus("failing")).toBe("down");
  });
  it("turns runs into hour verdicts the /status engine reads", () => {
    const h = hourlyVerdicts([{ at: new Date("2026-12-06T10:05:00Z"), ok: true }, { at: new Date("2026-12-06T10:10:00Z"), ok: false }, { at: new Date("2026-12-06T11:05:00Z"), ok: false }]);
    expect(h).toEqual([{ takenAt: new Date("2026-12-06T10:00:00Z"), overall: "degraded" }, { takenAt: new Date("2026-12-06T11:00:00Z"), overall: "down" }]);
    expect(hourVerdictsFromCounts([{ hour: new Date("2026-12-06T09:00:00Z"), runs: 12, failed: 0 }, { hour: new Date("2026-12-06T10:00:00Z"), runs: 0, failed: 0 }])).toEqual([{ takenAt: new Date("2026-12-06T09:00:00Z"), overall: "operational" }]);
  });
  it("validates status pages against the workspace's own services", () => {
    expect(validateStatusPage({ slug: "Acme", title: "Acme status", serviceIds: ["s1"], published: true }, ["s1"])).toEqual({ ok: true, value: { slug: "acme", title: "Acme status", serviceIds: ["s1"], published: true } });
    expect(validateStatusPage({ slug: "acme", title: "x", serviceIds: ["other"] }, ["s1"])).toEqual({ ok: false, error: "services_invalid" });
    expect(validateStatusPage({ slug: "admin", title: "x", serviceIds: ["s1"] }, ["s1"])).toEqual({ ok: false, error: "slug_invalid" });
    expect(validateStatusPage({ slug: "a", title: "x", serviceIds: ["s1"] }, ["s1"])).toEqual({ ok: false, error: "slug_invalid" });
  });
});

describe("watch board helpers", () => {
  it("puts failing first and keeps healthy last", async () => {
    const { urgencyRank } = await import("../watchKernel");
    const order = (["healthy", "unknown", "failing", "degraded"] as const).slice().sort((a, b) => urgencyRank(a) - urgencyRank(b));
    expect(order).toEqual(["failing", "degraded", "unknown", "healthy"]);
  });

  it("judges a past release from its own runs", async () => {
    const { releaseRowVerdict } = await import("../watchKernel");
    expect(releaseRowVerdict({ runs: 1, failed: 1 })).toBe("unknown");
    expect(releaseRowVerdict({ runs: 10, failed: 0 })).toBe("healthy");
    expect(releaseRowVerdict({ runs: 10, failed: 2 })).toBe("degraded");
    expect(releaseRowVerdict({ runs: 10, failed: 5 })).toBe("failing");
  });

  it("allows Run now at most every 30 seconds", async () => {
    const { canRunNow } = await import("../watchKernel");
    const now = new Date("2026-12-07T12:00:00Z");
    expect(canRunNow(null, now)).toBe(true);
    expect(canRunNow(new Date(now.getTime() - 10_000), now)).toBe(false);
    expect(canRunNow(new Date(now.getTime() - 30_000), now)).toBe(true);
  });

  it("offers one next action in the right order", async () => {
    const { nextAction } = await import("../watchKernel");
    const base = { verdict: "healthy" as const, checks: 2, enabledChecks: 2, hasPrevious: true, previousCommit: "abcdef1234", currentOutcome: null, canManage: true };
    expect(nextAction(base)).toEqual({ kind: "none" });
    expect(nextAction({ ...base, verdict: "failing" })).toMatchObject({ kind: "roll_back", label: "Roll back to abcdef1" });
    expect(nextAction({ ...base, verdict: "degraded", hasPrevious: false })).toEqual({ kind: "none" });
    expect(nextAction({ ...base, verdict: "failing", canManage: false })).toEqual({ kind: "none" });
    expect(nextAction({ ...base, verdict: "failing", currentOutcome: "rollback_started" })).toMatchObject({ kind: "rollback_in_progress" });
    expect(nextAction({ ...base, verdict: "failing", currentOutcome: "rollback_waiting_approval" })).toMatchObject({ kind: "rollback_in_progress", label: "Rollback waits for an approval" });
    // A refused rollback can be tried again by a person.
    expect(nextAction({ ...base, verdict: "failing", currentOutcome: "rollback_refused" })).toMatchObject({ kind: "roll_back" });
    expect(nextAction({ ...base, verdict: "unknown", checks: 0, enabledChecks: 0 })).toMatchObject({ kind: "add_check" });
    expect(nextAction({ ...base, verdict: "unknown", enabledChecks: 0 })).toMatchObject({ kind: "resume_checks" });
    expect(nextAction({ ...base, verdict: "unknown", checks: 0, enabledChecks: 0, canManage: false })).toEqual({ kind: "none" });
  });
});
