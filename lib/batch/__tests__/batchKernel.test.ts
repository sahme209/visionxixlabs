import { describe, expect, it } from "vitest";
import {
  afterFailedAttempt, backfillTimes, definitionDigest, initialTaskStates, nextScheduledRun, parseDefinition, propagate,
  attentionItems, BATCH_MAX_CATCH_UP_RUNS, downstreamToStart, dueScheduleTimes, mergeMissed, flowTriggerCycle, retryTaskStates, runDataDate, runEvidence, runStatusOf, slaDueAt, summarizeChange, topologicalLevels, type BatchDefinition,
} from "../batchKernel";

const base = {
  name: "nightly-ledger", serverId: "srv_1", schedule: "0 2 * * *", image: "python:3.12-slim", slaMinutes: 90,
  tasks: [
    { name: "extract", command: "python extract.py", retries: 2, retryDelaySeconds: 60 },
    { name: "transform", command: "python transform.py", dependsOn: ["extract"] },
    { name: "load", command: "python load.py", dependsOn: ["transform"] },
    { name: "report", command: "python report.py", dependsOn: ["extract"] },
  ],
};
const def = (over: Record<string, unknown> = {}): BatchDefinition => {
  const p = parseDefinition({ ...base, ...over });
  if (!p.ok) throw new Error(p.error);
  return p.definition;
};

describe("parseDefinition", () => {
  it("normalizes a valid DAG with defaults", () => {
    const d = def();
    expect(d.maxActiveRuns).toBe(1);
    expect(d.tasks[1]).toEqual({ name: "transform", command: "python transform.py", dependsOn: ["extract"], retries: 0, retryDelaySeconds: 60, timeoutMinutes: 30 });
    expect(d.environmentId).toBeNull();
  });
  it.each([
    [{ name: "Bad Name" }, "name_invalid"],
    [{ serverId: "" }, "server_required"],
    [{ schedule: "every day" }, "schedule_invalid"],
    [{ image: "UPPER:latest" }, "image_invalid"],
    [{ slaMinutes: 0 }, "sla_invalid"],
    [{ tasks: [] }, "tasks_required"],
    [{ tasks: [{ name: "a", command: "x" }, { name: "a", command: "y" }] }, "task_name_duplicate"],
    [{ tasks: [{ name: "a", command: "x", dependsOn: ["b"] }] }, "dependency_unknown"],
    [{ tasks: [{ name: "a", command: "x", dependsOn: ["a"] }] }, "dependency_self"],
    [{ tasks: [{ name: "a", command: "x", dependsOn: ["b"] }, { name: "b", command: "y", dependsOn: ["a"] }] }, "dependency_cycle"],
    [{ tasks: [{ name: "a", command: "x", retries: 9 }] }, "task_retries_invalid"],
    [{ env: { DB_PASSWORD: "x" } }, "env_credential_named"],
    [{ env: { V19_TASK: "x" } }, "env_invalid"],
  ])("refuses %j with %s", (over, error) => {
    const p = parseDefinition({ ...base, ...over });
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.error).toBe(error);
  });
  it("accepts a by-hand flow and registry images with digests", () => {
    const d = def({ schedule: "", image: `ghcr.io/acme/jobs:1.4@sha256:${"a".repeat(64)}` });
    expect(d.schedule).toBeNull();
  });
});

describe("DAG rules", () => {
  it("levels tasks topologically", () => {
    expect(topologicalLevels(def().tasks)).toEqual([["extract"], ["report", "transform"], ["load"]]);
  });
  it("queues roots, then downstream only when every upstream succeeded", () => {
    const d = def();
    const start = initialTaskStates(d);
    expect(start.map((s) => s.status)).toEqual(["queued", "waiting", "waiting", "waiting"]);
    const afterExtract = propagate(d, start.map((s) => (s.name === "extract" ? { ...s, status: "succeeded" } : s)));
    expect(afterExtract.map((s) => s.status)).toEqual(["succeeded", "queued", "waiting", "queued"]);
  });
  it("marks everything downstream of a failure upstream_failed and fails the run", () => {
    const d = def();
    const states = propagate(d, initialTaskStates(d).map((s) => (s.name === "extract" ? { ...s, status: "failed" } : s)));
    expect(states.map((s) => s.status)).toEqual(["failed", "upstream_failed", "upstream_failed", "upstream_failed"]);
    expect(runStatusOf(states)).toBe("failed");
  });
  it("derives run status", () => {
    expect(runStatusOf([{ name: "a", status: "queued" }])).toBe("queued");
    expect(runStatusOf([{ name: "a", status: "succeeded" }, { name: "b", status: "queued" }])).toBe("running");
    expect(runStatusOf([{ name: "a", status: "succeeded" }])).toBe("succeeded");
    expect(runStatusOf([{ name: "a", status: "succeeded" }, { name: "b", status: "cancelled" }])).toBe("cancelled");
  });
});

describe("flows that run after other flows", () => {
  it("parses after, sorted and deduplicated, and keeps older digests when empty", () => {
    expect(def({ after: ["ledger", " fx-rates", "ledger"] }).after).toEqual(["fx-rates", "ledger"]);
    expect(def()).not.toHaveProperty("after");
    expect(definitionDigest(def({ after: [] }))).toBe(definitionDigest(def()));
  });
  it("refuses bad names, too many and itself", () => {
    expect(parseDefinition({ ...base, after: ["Bad Name"] })).toMatchObject({ ok: false, error: "after_invalid" });
    expect(parseDefinition({ ...base, after: ["a", "b", "c", "d", "e", "f"] })).toMatchObject({ ok: false, error: "after_invalid" });
    expect(parseDefinition({ ...base, after: ["nightly-ledger"] })).toMatchObject({ ok: false, error: "after_self" });
  });
  it("summarizes a change to the links", () => {
    expect(summarizeChange(def(), def({ after: ["fx-rates"] }))).toEqual([{ kind: "after", detail: "Runs after nothing → fx-rates" }]);
  });
  it("finds loops across flows", () => {
    expect(flowTriggerCycle({ a: [], b: ["a"], c: ["a", "b"] })).toBeNull();
    expect(flowTriggerCycle({ a: ["c"], b: ["a"], c: ["b"] })).toEqual(["a", "c", "b", "a"]);
  });
  it("starts a downstream flow only once every upstream succeeded for the date", () => {
    const flows = [
      { id: "d1", name: "report", status: "active", after: ["ledger", "fx-rates"] },
      { id: "d2", name: "archive", status: "active", after: ["ledger"] },
      { id: "d3", name: "paused-one", status: "paused", after: ["ledger"] },
    ];
    expect(downstreamToStart("ledger", flows, new Set(["ledger"]))).toEqual(["d2"]);
    expect(downstreamToStart("ledger", flows, new Set(["ledger", "fx-rates"]))).toEqual(["d1", "d2"]);
    expect(downstreamToStart("fx-rates", flows, new Set(["fx-rates"]))).toEqual([]);
  });
  it("uses a retry's original date as its data date", () => {
    const d = new Date("2026-12-08T02:00:00Z");
    expect(runDataDate({ logicalDate: new Date(), retryForDate: d })).toBe(d);
    expect(runDataDate({ logicalDate: d, retryForDate: null })).toBe(d);
  });
});

describe("retry from failure", () => {
  const S = (pairs: Record<string, string>) => Object.entries(pairs).map(([name, status]) => ({ name, status: status as never }));
  it("carries over succeeded tasks and re-runs only the failed branch", () => {
    const r = retryTaskStates(def(), S({ extract: "succeeded", transform: "failed", load: "upstream_failed", report: "succeeded" }));
    expect(r?.carried).toEqual(["extract", "report"]);
    expect(r?.rerun).toEqual(["transform", "load"]);
    expect(r?.states.map((s) => s.status)).toEqual(["succeeded", "queued", "waiting", "succeeded"]);
  });
  it("starts from the root when the root failed", () => {
    const r = retryTaskStates(def(), S({ extract: "failed", transform: "upstream_failed", load: "upstream_failed", report: "upstream_failed" }));
    expect(r?.carried).toEqual([]);
    expect(r?.states.map((s) => s.status)).toEqual(["queued", "waiting", "waiting", "waiting"]);
  });
  it("re-runs cancelled tasks and tasks missing from the old run", () => {
    const r = retryTaskStates(def(), S({ extract: "succeeded", transform: "cancelled" }));
    expect(r?.rerun).toEqual(["transform", "load", "report"]);
    expect(r?.states.map((s) => s.status)).toEqual(["succeeded", "queued", "waiting", "queued"]);
  });
  it("refuses when everything already succeeded", () => {
    expect(retryTaskStates(def(), S({ extract: "succeeded", transform: "succeeded", load: "succeeded", report: "succeeded" }))).toBeNull();
  });
  it("keeps older evidence digests unchanged and records the retried run when set", () => {
    const input = { runId: "r2", flowId: "f", flowName: "n", version: 1, definitionDigest: "d", approvedChangeId: null, approvedByUserId: null, selfApproved: false, trigger: "retry", logicalDate: "2026-12-07T02:00:00.000Z", status: "succeeded" as const, slaMissed: false, serverId: null, tasks: [] };
    const plain = runEvidence(input);
    const retry = runEvidence({ ...input, retryOfRunId: "r1" });
    expect(plain.record).not.toHaveProperty("retryOfRunId");
    expect(retry.record.retryOfRunId).toBe("r1");
    expect(retry.digest).not.toBe(plain.digest);
  });
});

describe("needs you", () => {
  const t = (m: number) => new Date(Date.UTC(2026, 11, 7, 10, m));
  const flows = [
    { id: "f1", name: "ledger", status: "active", serverId: "s1", schedule: "0 2 * * *" },
    { id: "f2", name: "export", status: "active", serverId: "s2", schedule: "0 3 * * *" },
    { id: "f3", name: "manual", status: "active", serverId: "s2", schedule: null },
  ];
  const run = (id: string, flowId: string, status: string, m: number, extra: Partial<{ slaMissed: boolean; retryOfRunId: string }> = {}) =>
    ({ id, flowId, status, slaMissed: false, createdAt: t(m), finishedAt: status === "running" ? null : t(m + 1), retryOfRunId: null, ...extra });
  it("puts failures first, then late runs, offline servers and approvals", () => {
    const items = attentionItems({
      flows,
      runs: [run("r1", "f1", "failed", 5), run("r2", "f2", "running", 1, { slaMissed: true })],
      changes: [{ id: "c1", flowId: "f3", flowName: "manual", createdAt: t(0), mine: false }],
      serversOnline: { s1: true, s2: false },
    });
    expect(items.map((i) => i.kind)).toEqual(["failed", "late", "server_offline", "approval"]);
    expect(items[0]).toMatchObject({ flowName: "ledger", runId: "r1" });
    // The by-hand flow on the same offline server isn't flagged: nothing is due.
    expect(items.filter((i) => i.kind === "server_offline").map((i) => i.flowId)).toEqual(["f2"]);
  });
  it("drops a failure once a newer run exists or it was retried", () => {
    const newer = attentionItems({ flows, runs: [run("r1", "f1", "failed", 1), run("r3", "f1", "succeeded", 9)], changes: [], serversOnline: { s1: true, s2: true } });
    expect(newer).toEqual([]);
    const retried = attentionItems({ flows, runs: [run("r1", "f1", "failed", 1), run("r4", "f1", "failed", 9, { retryOfRunId: "r9" }), run("r9", "f1", "failed", 0)], changes: [], serversOnline: { s1: true, s2: true } });
    expect(retried.map((i) => i.runId)).toEqual(["r4"]);
  });
});

describe("retries, SLA and schedules", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  it("retries with doubling delay, then fails", () => {
    const t = { retries: 2, retryDelaySeconds: 60 };
    expect(afterFailedAttempt(t, 1, now)).toEqual({ status: "queued", notBefore: new Date("2026-12-06T10:01:00Z") });
    expect(afterFailedAttempt(t, 2, now)).toEqual({ status: "queued", notBefore: new Date("2026-12-06T10:02:00Z") });
    expect(afterFailedAttempt(t, 3, now)).toEqual({ status: "failed" });
  });
  it("computes next runs, SLA due times and backfill times", () => {
    expect(nextScheduledRun(def(), now)?.toISOString()).toBe("2026-12-07T02:00:00.000Z");
    expect(nextScheduledRun(def({ schedule: null }), now)).toBeNull();
    expect(slaDueAt(def(), new Date("2026-12-07T02:00:00Z"))?.toISOString()).toBe("2026-12-07T03:30:00.000Z");
    const times = backfillTimes("0 2 * * *", new Date("2026-12-01T02:00:00Z"), new Date("2026-12-03T23:00:00Z"));
    expect(times?.map((t) => t.toISOString())).toEqual(["2026-12-01T02:00:00.000Z", "2026-12-02T02:00:00.000Z", "2026-12-03T02:00:00.000Z"]);
    expect(backfillTimes("* * * * *", new Date("2026-12-01T00:00:00Z"), new Date("2026-12-02T00:00:00Z"), 100)).toBeNull();
  });
});

describe("governance evidence", () => {
  it("summarizes a change for the reviewer", () => {
    const before = def();
    const after = def({ schedule: "30 2 * * *", tasks: [...base.tasks.slice(0, 3), { name: "notify", command: "echo done", dependsOn: ["load"] }].map((t) => (t.name === "load" ? { ...t, command: "python load.py --full" } : t)) });
    expect(summarizeChange(before, after).map((l) => `${l.kind}:${l.detail}`)).toEqual([
      "task_added:notify", "task_removed:report", "task_changed:load: command", "schedule:0 2 * * * → 30 2 * * *",
    ]);
    expect(summarizeChange(null, before)[0].kind).toBe("created");
  });
  it("gives the same definition the same digest regardless of key order", () => {
    const a = def();
    const b = Object.fromEntries(Object.entries(a).reverse()) as unknown as BatchDefinition;
    expect(definitionDigest(b)).toBe(definitionDigest(a));
    expect(definitionDigest(def({ image: "python:3.13-slim" }))).not.toBe(definitionDigest(a));
  });
  it("seals a run record that changes when any attempt changes", () => {
    const input = { runId: "r", flowId: "f", flowName: "n", version: 2, definitionDigest: "d", approvedChangeId: "c", approvedByUserId: "u2", selfApproved: false, trigger: "schedule", logicalDate: "2026-12-07T02:00:00.000Z", status: "succeeded" as const, slaMissed: false, serverId: "s", tasks: [{ name: "a", status: "succeeded", attempts: [{ attempt: 1, status: "succeeded", exitCode: 0, reason: null, startedAt: null, finishedAt: null }] }] };
    const one = runEvidence(input), two = runEvidence({ ...input, tasks: [{ ...input.tasks[0], attempts: [{ ...input.tasks[0].attempts[0], exitCode: 1 }] }] });
    expect(one.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(one.digest).not.toBe(two.digest);
    expect(one.record.format).toBe("v19.batch.run.v1");
  });
});

describe("V19 Secrets names in batch flows", () => {
  it("normalizes, dedupes and sorts secret names", () => {
    expect(def({ secrets: ["warehouse_password", "api_token", "api_token"] }).secrets).toEqual(["api_token", "warehouse_password"]);
    expect(def().secrets).toBeUndefined();
  });
  it("refuses bad names", () => {
    expect(parseDefinition({ ...base, secrets: ["Bad Name"] })).toMatchObject({ ok: false, error: "secrets_invalid" });
    expect(parseDefinition({ ...base, secrets: "api_token" })).toMatchObject({ ok: false, error: "secrets_invalid" });
  });
  it("lists secret changes in the change summary", () => {
    const lines = summarizeChange(def(), def({ secrets: ["api_token"] }));
    expect(lines.find((l) => l.kind === "secrets")?.detail).toContain("api_token");
  });
});

describe("missed schedule times", () => {
  const at = (iso: string) => new Date(iso);
  it("finds the one due time in a normal tick and misses nothing", () => {
    const due = dueScheduleTimes("0 2 * * *", at("2027-01-02T02:00:00Z"), at("2027-01-02T02:00:30Z"), 1);
    expect(due.run.map((d) => d.toISOString())).toEqual(["2027-01-02T02:00:00.000Z"]);
    expect(due.missed).toBeNull();
  });
  it("runs only the newest after an outage and keeps the rest as one window", () => {
    const due = dueScheduleTimes("*/15 * * * *", at("2027-01-02T01:00:00Z"), at("2027-01-02T02:05:00Z"), 1);
    expect(due.run.map((d) => d.toISOString())).toEqual(["2027-01-02T02:00:00.000Z"]);
    expect(due.missed).toEqual({ from: at("2027-01-02T01:00:00Z"), to: at("2027-01-02T01:45:00Z"), count: 4, atLeast: false });
  });
  it("catches up at most the newest 24, oldest first", () => {
    const due = dueScheduleTimes("0 * * * *", at("2027-01-01T00:00:00Z"), at("2027-01-02T05:30:00Z"), BATCH_MAX_CATCH_UP_RUNS);
    expect(due.run).toHaveLength(24);
    expect(due.run[0].toISOString()).toBe("2027-01-01T06:00:00.000Z");
    expect(due.run[23].toISOString()).toBe("2027-01-02T05:00:00.000Z");
    expect(due.missed).toEqual({ from: at("2027-01-01T00:00:00Z"), to: at("2027-01-01T05:00:00Z"), count: 6, atLeast: false });
  });
  it("after a pause runs none and lists every skipped time", () => {
    const due = dueScheduleTimes("0 2 * * *", at("2027-01-01T03:00:00Z"), at("2027-01-04T12:00:00Z"), 0);
    expect(due.run).toEqual([]);
    expect(due.missed).toEqual({ from: at("2027-01-02T02:00:00Z"), to: at("2027-01-04T02:00:00Z"), count: 3, atLeast: false });
  });
  it("says 'at least' instead of guessing when the gap is longer than the look-back", () => {
    const due = dueScheduleTimes("0 2 * * *", at("2026-10-01T00:00:00Z"), at("2027-01-04T12:00:00Z"), 1);
    expect(due.run.map((d) => d.toISOString())).toEqual(["2027-01-04T02:00:00.000Z"]);
    expect(due.missed?.atLeast).toBe(true);
    expect(due.missed?.from).toEqual(at("2026-10-01T00:00:00Z"));
    expect(due.missed?.count).toBe(30);
  });
  it("finds nothing before the window starts or for a bad schedule", () => {
    expect(dueScheduleTimes("0 2 * * *", at("2027-01-02T03:00:00Z"), at("2027-01-02T02:00:00Z"), 1)).toEqual({ run: [], missed: null });
    expect(dueScheduleTimes("nope", at("2027-01-02T00:00:00Z"), at("2027-01-02T03:00:00Z"), 1)).toEqual({ run: [], missed: null });
  });
  it("merges a new window into the held one", () => {
    const a = { from: at("2027-01-01T00:00:00Z"), to: at("2027-01-01T02:00:00Z"), count: 3, atLeast: false };
    const b = { from: at("2027-01-02T00:00:00Z"), to: at("2027-01-02T01:00:00Z"), count: 2, atLeast: true };
    expect(mergeMissed(a, b)).toEqual({ from: a.from, to: b.to, count: 5, atLeast: true });
    expect(mergeMissed(null, b)).toBe(b);
    expect(mergeMissed(a, null)).toBe(a);
  });
  it("catch-up is part of the approved definition and omitted when it is the default", () => {
    expect(def().catchUp).toBeUndefined();
    expect(def({ catchUp: "latest" }).catchUp).toBeUndefined();
    expect(definitionDigest(def({ catchUp: "latest" }))).toBe(definitionDigest(def()));
    expect(def({ catchUp: "all" }).catchUp).toBe("all");
    expect(parseDefinition({ ...base, catchUp: "sometimes" })).toEqual({ ok: false, error: "catch_up_invalid" });
    expect(summarizeChange(def(), def({ catchUp: "all" }))).toEqual([{ kind: "catch_up", detail: "Missed schedule times: run only the latest → run each (up to 24)" }]);
  });
  it("puts missed times in Needs you after failures and before approvals", () => {
    const items = attentionItems({
      flows: [{ id: "f1", name: "nightly", status: "paused", serverId: "s1", schedule: "0 2 * * *", missed: { from: at("2027-01-01T02:00:00Z"), to: at("2027-01-03T02:00:00Z"), count: 3, atLeast: false } }],
      runs: [], changes: [{ id: "c1", flowId: "f1", flowName: "nightly", createdAt: at("2027-01-01T00:00:00Z"), mine: false }], serversOnline: { s1: true },
    });
    expect(items.map((i) => i.kind)).toEqual(["missed_runs", "approval"]);
    expect(items[0].missed).toEqual({ from: "2027-01-01T02:00:00.000Z", to: "2027-01-03T02:00:00.000Z", count: 3, atLeast: false });
  });
});
