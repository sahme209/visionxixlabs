import { describe, expect, it } from "vitest";
import {
  afterWaitAttempt, attentionItems, backfillTimes, definitionDigest, definitionServers, dueScheduleTimes, nextScheduledRun, outputEnvKey, outputsOf,
  parseDefinition, parseTaskOutputs, propagate, recordAttempt, retryTaskStates, runEvidence, runParams, runStatusOf, storedOverrides, summarizeChange,
  taskImage, taskServerId, upstreamOf, type AttemptRecord, type BatchDefinition, type TaskState,
} from "../batchKernel";

const base = {
  name: "nightly-ledger", serverId: "srv_1", schedule: "0 2 * * *", image: "python:3.12-slim",
  tasks: [{ name: "extract", command: "python extract.py" }, { name: "load", command: "python load.py", dependsOn: ["extract"] }],
};
const parse = (over: Record<string, unknown> = {}) => parseDefinition({ ...base, ...over });
const def = (over: Record<string, unknown> = {}): BatchDefinition => { const p = parse(over); if (!p.ok) throw new Error(p.error); return p.definition; };
const st = (o: Record<string, string>): TaskState[] => Object.entries(o).map(([name, status]) => ({ name, status: status as TaskState["status"] }));
const after = (d: BatchDefinition, o: Record<string, string>) => Object.fromEntries(propagate(d, st(o)).map((s) => [s.name, s.status]));

describe("older definitions keep their digest", () => {
  it("adds no key for a default, the flow's own image or the flow's own server", () => {
    const plain = def();
    const same = def({ timezone: "UTC", params: {}, tasks: [{ name: "extract", command: "python extract.py", image: "python:3.12-slim", serverId: "srv_1", runWhen: "all_succeeded" }, { name: "load", command: "python load.py", dependsOn: ["extract"] }] });
    expect(definitionDigest(same)).toBe(definitionDigest(plain));
    expect(Object.keys(plain.tasks[0])).toEqual(["name", "command", "dependsOn", "retries", "retryDelaySeconds", "timeoutMinutes"]);
  });
});

describe("a task's own image and server", () => {
  const d = def({ tasks: [{ name: "extract", command: "x", image: "ghcr.io/acme/extract:2", serverId: "srv_2" }, { name: "load", command: "y", dependsOn: ["extract"] }] });
  it("uses the task's when given, else the flow's", () => {
    expect([taskImage(d, d.tasks[0]), taskImage(d, d.tasks[1])]).toEqual(["ghcr.io/acme/extract:2", "python:3.12-slim"]);
    expect([taskServerId(d, d.tasks[0]), taskServerId(d, d.tasks[1])]).toEqual(["srv_2", "srv_1"]);
    expect(definitionServers(d)).toEqual(["srv_1", "srv_2"]);
  });
  it("refuses a bad image or server id by task name", () => {
    expect(parse({ tasks: [{ name: "a", command: "x", image: "Not An Image" }] })).toMatchObject({ ok: false, error: "task_image_invalid", detail: "a" });
    expect(parse({ tasks: [{ name: "a", command: "x", serverId: "bad id!" }] })).toMatchObject({ ok: false, error: "task_server_invalid", detail: "a" });
  });
  it("tells the reviewer which task moved", () => {
    expect(summarizeChange(def({ tasks: [{ name: "extract", command: "x" }, { name: "load", command: "y", dependsOn: ["extract"] }] }), d).map((l) => l.detail)).toEqual(["extract: image, server"]);
  });
  it("lists a flow whose second server is offline", () => {
    const items = attentionItems({ flows: [{ id: "f", name: "n", status: "active", serverId: "srv_1", serverIds: ["srv_1", "srv_2"], schedule: "0 2 * * *" }], runs: [], changes: [], serversOnline: { srv_1: true, srv_2: false } });
    expect(items.map((i) => i.kind)).toEqual(["server_offline"]);
  });
});

describe("tasks that wait for data", () => {
  it("accepts a waiting rule with defaults and limits", () => {
    expect(def({ tasks: [{ name: "file-ready", command: "test -f /data/in.csv", waitFor: {} }] }).tasks[0].waitFor).toEqual({ everySeconds: 60, timeoutMinutes: 60 });
    expect(parse({ tasks: [{ name: "w", command: "x", waitFor: { everySeconds: 5 } }] })).toMatchObject({ ok: false, error: "task_wait_invalid" });
    expect(parse({ tasks: [{ name: "w", command: "x", waitFor: { timeoutMinutes: 24 * 60 + 1 } }] })).toMatchObject({ ok: false, error: "task_wait_invalid" });
    expect(parse({ tasks: [{ name: "w", command: "x", retries: 2, waitFor: {} }] })).toMatchObject({ ok: false, error: "task_wait_with_retries" });
  });
  it("checks again while the window from the first try is open, then fails", () => {
    const first = new Date("2027-01-01T00:00:00Z");
    const wait = { everySeconds: 60, timeoutMinutes: 10 };
    expect(afterWaitAttempt(wait, first, new Date("2027-01-01T00:05:00Z"))).toEqual({ status: "queued", notBefore: new Date("2027-01-01T00:06:00Z") });
    expect(afterWaitAttempt(wait, first, new Date("2027-01-01T00:09:00Z"))).toEqual({ status: "queued", notBefore: new Date("2027-01-01T00:10:00Z") });
    expect(afterWaitAttempt(wait, first, new Date("2027-01-01T00:09:30Z"))).toEqual({ status: "failed" });
  });
  it("keeps only the first and latest of many 'not yet' checks", () => {
    const rec = (attempt: number, status = "not_yet"): AttemptRecord => ({ attempt, status, exitCode: 1, reason: null, startedAt: null, finishedAt: null });
    let list: AttemptRecord[] = [];
    for (let i = 1; i <= 500; i++) list = recordAttempt(list, rec(i));
    expect(list.map((a) => a.attempt)).toEqual([1, 500]);
    list = recordAttempt(list, rec(501, "succeeded"));
    expect(list.map((a) => `${a.attempt}:${a.status}`)).toEqual(["1:not_yet", "500:not_yet", "501:succeeded"]);
  });
});

describe("when a task runs", () => {
  const d = def({ tasks: [
    { name: "extract", command: "x" }, { name: "load", command: "y", dependsOn: ["extract"] },
    { name: "cleanup", command: "rm -rf /tmp/work", dependsOn: ["load"], runWhen: "all_done" },
    { name: "tell-team", command: "notify", dependsOn: ["load"], runWhen: "any_failed" },
    { name: "after-tell", command: "z", dependsOn: ["tell-team"] },
  ] });
  it("refuses an unknown rule and a rule on a task with nothing upstream", () => {
    expect(parse({ tasks: [{ name: "a", command: "x" }, { name: "b", command: "y", dependsOn: ["a"], runWhen: "sometimes" }] })).toMatchObject({ ok: false, error: "task_run_when_invalid", detail: "b" });
    expect(parse({ tasks: [{ name: "a", command: "x", runWhen: "all_done" }] })).toMatchObject({ ok: false, error: "task_run_when_needs_dependency" });
  });
  it("on success: clean-up runs, the on-failure task and what follows it are skipped, and the run succeeded", () => {
    const s = after(d, { extract: "succeeded", load: "succeeded", cleanup: "waiting", "tell-team": "waiting", "after-tell": "waiting" });
    expect(s).toEqual({ extract: "succeeded", load: "succeeded", cleanup: "queued", "tell-team": "skipped", "after-tell": "skipped" });
    expect(runStatusOf(st({ ...s, cleanup: "succeeded" }))).toBe("succeeded");
  });
  it("on failure: clean-up and the on-failure task both run, and the run still failed", () => {
    const s = after(d, { extract: "failed", load: "waiting", cleanup: "waiting", "tell-team": "waiting", "after-tell": "waiting" });
    expect(s).toEqual({ extract: "failed", load: "upstream_failed", cleanup: "queued", "tell-team": "queued", "after-tell": "waiting" });
    expect(runStatusOf(st({ ...s, cleanup: "succeeded", "tell-team": "succeeded", "after-tell": "succeeded" }))).toBe("failed");
  });
  it("waits for every upstream task to finish before a clean-up starts", () => {
    const two = def({ tasks: [{ name: "a", command: "x" }, { name: "b", command: "y" }, { name: "cleanup", command: "z", dependsOn: ["a", "b"], runWhen: "all_done" }] });
    expect(after(two, { a: "failed", b: "running", cleanup: "waiting" }).cleanup).toBe("waiting");
    expect(after(two, { a: "failed", b: "succeeded", cleanup: "waiting" }).cleanup).toBe("queued");
  });
  it("a retry runs skipped tasks' rules again", () => {
    const plan = retryTaskStates(d, st({ extract: "failed", load: "upstream_failed", cleanup: "succeeded", "tell-team": "succeeded", "after-tell": "succeeded" }));
    expect(plan?.rerun).toEqual(["extract", "load"]);
  });
});

describe("schedules in a time zone", () => {
  const ny = def({ schedule: "30 2 * * *", timezone: "America/New_York" });
  it("refuses an unknown zone and treats UTC as no zone", () => {
    expect(parse({ timezone: "Mars/Olympus" })).toMatchObject({ ok: false, error: "timezone_invalid" });
    expect(def({ timezone: "Etc/UTC" }).timezone).toBeUndefined();
  });
  it("runs at the local time, in winter and in summer", () => {
    expect(nextScheduledRun(ny, new Date("2027-01-10T00:00:00Z"))?.toISOString()).toBe("2027-01-10T07:30:00.000Z");
    expect(nextScheduledRun(ny, new Date("2027-07-10T00:00:00Z"))?.toISOString()).toBe("2027-07-10T06:30:00.000Z");
  });
  it("does not run a time in the hour that is skipped when clocks go forward", () => {
    // 2027-03-14: 02:00 → 03:00 in New York, so 02:30 does not exist that day.
    expect(nextScheduledRun(ny, new Date("2027-03-14T00:00:00Z"))?.toISOString()).toBe("2027-03-15T06:30:00.000Z");
  });
  it("runs a time in the repeated hour once when clocks go back, but an hourly schedule every real hour", () => {
    // 2027-11-07: 01:30 happens twice in New York (05:30Z and 06:30Z).
    const once = backfillTimes("30 1 * * *", new Date("2027-11-07T00:00:00Z"), new Date("2027-11-07T12:00:00Z"), 100, "America/New_York");
    expect(once?.map((t) => t.toISOString())).toEqual(["2027-11-07T05:30:00.000Z"]);
    const hourly = backfillTimes("30 * * * *", new Date("2027-11-07T05:00:00Z"), new Date("2027-11-07T07:00:00Z"), 100, "America/New_York");
    expect(hourly?.map((t) => t.toISOString())).toEqual(["2027-11-07T05:30:00.000Z", "2027-11-07T06:30:00.000Z"]);
  });
  it("finds missed times in the zone", () => {
    const due = dueScheduleTimes("0 9 * * *", new Date("2027-07-01T00:00:00Z"), new Date("2027-07-03T23:00:00Z"), 1, "Asia/Karachi");
    expect(due.run.map((t) => t.toISOString())).toEqual(["2027-07-03T04:00:00.000Z"]);
    expect(due.missed).toMatchObject({ count: 2, atLeast: false });
  });
  it("handles zones off the hour", () => {
    expect(nextScheduledRun(def({ schedule: "0 6 * * *", timezone: "Asia/Kolkata" }), new Date("2027-01-10T00:00:00Z"))?.toISOString()).toBe("2027-01-10T00:30:00.000Z");
  });
  it("says the zone change to the reviewer", () => {
    expect(summarizeChange(def(), ny).map((l) => l.detail)).toContain("Schedule time zone: UTC → America/New_York");
  });
});

describe("run settings", () => {
  const d = def({ params: { REGION: "us", FULL_RELOAD: "no" } });
  it("refuses bad names, credential names and too many", () => {
    expect(parse({ params: { region: "us" } })).toMatchObject({ ok: false, error: "params_invalid" });
    expect(parse({ params: { API_TOKEN: "x" } })).toMatchObject({ ok: false, error: "params_credential_named" });
    expect(parse({ params: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`P${i}`, "v"])) })).toMatchObject({ ok: false, error: "params_invalid" });
  });
  it("uses defaults, and a person's values for declared names only", () => {
    expect(runParams(d, undefined)).toEqual({ ok: true, params: { REGION: "us", FULL_RELOAD: "no" }, overrides: {} });
    expect(runParams(d, { REGION: "eu", FULL_RELOAD: "no" })).toEqual({ ok: true, params: { REGION: "eu", FULL_RELOAD: "no" }, overrides: { REGION: "eu" } });
    expect(runParams(d, { COMMAND: "rm -rf /" })).toMatchObject({ ok: false, error: "params_unknown", detail: "COMMAND" });
    expect(runParams(d, { REGION: "a\nb" })).toMatchObject({ ok: false, error: "params_invalid" });
    expect(runParams(d, ["REGION"])).toMatchObject({ ok: false, error: "params_invalid" });
  });
  it("reads stored values back, dropping names the version does not declare", () => {
    expect(storedOverrides(d, { REGION: "eu", GONE: "x", FULL_RELOAD: 3 })).toEqual({});
    expect(storedOverrides(d, { REGION: "eu", GONE: "x" })).toEqual({ REGION: "eu" });
  });
});

describe("values passed between tasks", () => {
  it("reads marked lines only, last one per name wins, within limits", () => {
    const log = ["rows loaded", "##v19-output rows=41", "##v19-output rows=42\r", "##v19-output Bad=1", " ##v19-output indented=1", `##v19-output long=${"x".repeat(600)}`, "##v19-output empty="].join("\n");
    const out = parseTaskOutputs(log);
    expect(out.rows).toBe("42");
    expect(out.long).toHaveLength(500);
    expect(out.empty).toBe("");
    expect(Object.keys(out).sort()).toEqual(["empty", "long", "rows"]);
    const many = Array.from({ length: 15 }, (_, i) => `##v19-output n${i}=v`).join("\n");
    expect(Object.keys(parseTaskOutputs(many))).toHaveLength(10);
  });
  it("names them for downstream tasks and reaches indirect upstream tasks", () => {
    expect(outputEnvKey("extract-eu", "row_count")).toBe("V19_OUT_EXTRACT_EU_ROW_COUNT");
    const d = def({ tasks: [{ name: "a", command: "x" }, { name: "b", command: "y", dependsOn: ["a"] }, { name: "c", command: "z", dependsOn: ["b"] }, { name: "d", command: "w" }] });
    expect(upstreamOf(d, "c")).toEqual(["a", "b"]);
    expect(upstreamOf(d, "a")).toEqual([]);
  });
  it("ignores stored values that are not name: text", () => {
    expect(outputsOf({ rows: "42", Bad: "1", n: 3 })).toEqual({ rows: "42" });
    expect(outputsOf([1])).toEqual({});
  });
  it("seals them in the run record without changing older records", () => {
    const input = { runId: "r", flowId: "f", flowName: "n", version: 1, definitionDigest: "d", approvedChangeId: null, approvedByUserId: null, selfApproved: false, trigger: "manual", logicalDate: "2027-01-01T00:00:00.000Z", status: "succeeded" as const, slaMissed: false, serverId: "srv_1", tasks: [{ name: "a", status: "succeeded", attempts: [] }] };
    const plain = runEvidence(input).digest;
    expect(runEvidence({ ...input, tasks: [{ name: "a", status: "succeeded", attempts: [], outputs: { rows: "42" } }] }).digest).not.toBe(plain);
    expect(runEvidence({ ...input, params: { REGION: "eu" } }).digest).not.toBe(plain);
    expect(runEvidence({ ...input }).digest).toBe(plain);
  });
});
