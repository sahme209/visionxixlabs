import { describe, expect, it } from "vitest";
import { previousCronRun,
  bucketTraffic, cronMatches, deployHookTokenShapeOk, describeCron, describeLimits, limitsLabel, mergeConfig, mergeTopPaths, nextCronRun, parseCron, parseEvents, parseJobResults, parseTraffic,
  pushDecision, pushTouchesRoot, summarizeTraffic, validateJobs, validateScale, validateVariables, validBranch, variablesOf,
} from "../hostingOps";

const sha = "a".repeat(40);
const push = (over: Record<string, unknown> = {}) => ({ ref: "refs/heads/main", after: sha, installation: { id: 42 }, repository: { full_name: "Acme/Web" }, ...over });

describe("scaling", () => {
  it("accepts 1–10 copies and optional limits", () => {
    expect(validateScale({ instances: 3, cpuLimit: "0.5", memoryLimitMb: 512 })).toEqual({ ok: true, value: { instances: 3, cpuLimit: 0.5, memoryLimitMb: 512 } });
    expect(validateScale({ instances: 1, cpuLimit: null, memoryLimitMb: "" })).toEqual({ ok: true, value: { instances: 1, cpuLimit: null, memoryLimitMb: null } });
  });
  it("refuses out-of-range values", () => {
    expect(validateScale({ instances: 0 })).toMatchObject({ error: "instances_invalid" });
    expect(validateScale({ instances: 11 })).toMatchObject({ error: "instances_invalid" });
    expect(validateScale({ instances: 1.5 })).toMatchObject({ error: "instances_invalid" });
    expect(validateScale({ instances: 1, cpuLimit: 0.01 })).toMatchObject({ error: "cpu_limit_invalid" });
    expect(validateScale({ instances: 1, memoryLimitMb: 32 })).toMatchObject({ error: "memory_limit_invalid" });
  });
  it("labels limits so a change is noticed", () => {
    expect(limitsLabel(null, null)).toBe("cpu=none;mem=none");
    expect(limitsLabel(1, 256)).toBe("cpu=1;mem=256");
  });
});

describe("Git auto-deploy", () => {
  it("deploys new commits on branches", () => {
    expect(pushDecision(push())).toEqual({ action: "deploy", installationId: "42", repositoryFullName: "acme/web", branch: "main", commitSha: sha });
    expect(pushDecision(push({ ref: "refs/heads/release/1.2" }))).toMatchObject({ action: "deploy", branch: "release/1.2" });
  });
  it("ignores tags, deletions and empty pushes", () => {
    expect(pushDecision(push({ ref: "refs/tags/v1" }))).toMatchObject({ action: "ignore", reason: "not_a_branch" });
    expect(pushDecision(push({ deleted: true }))).toMatchObject({ action: "ignore", reason: "branch_deleted" });
    expect(pushDecision(push({ after: "0".repeat(40) }))).toMatchObject({ action: "ignore", reason: "no_commit" });
    expect(pushDecision(push({ installation: undefined }))).toMatchObject({ action: "ignore" });
    expect(pushDecision(null)).toMatchObject({ action: "ignore" });
  });
  it("validates branch names", () => {
    expect(validBranch("main")).toBe(true);
    expect(validBranch("feature/x")).toBe(true);
    for (const b of ["", "../x", "a..b", "/x", "x/", "x.lock", "a b", 5]) expect(validBranch(b)).toBe(false);
  });
  it("checks deploy hook token shape", () => {
    expect(deployHookTokenShapeOk(`v19dh_${"A".repeat(43)}`)).toBe(true);
    expect(deployHookTokenShapeOk(`v19dh_${"A".repeat(42)}`)).toBe(false);
    expect(deployHookTokenShapeOk(`v19hs_${"A".repeat(43)}`)).toBe(false);
  });
});

describe("cron", () => {
  it("parses ranges, steps and lists", () => {
    const s = parseCron("*/15 9-17 * * 1-5")!;
    expect([...s.minute]).toEqual([0, 15, 30, 45]);
    expect(s.hour.has(9) && s.hour.has(17) && !s.hour.has(18)).toBe(true);
    expect(parseCron("0 0 * * 7")!.weekday.has(0)).toBe(true);
    for (const bad of ["", "* * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "5-1 * * * *", "*/0 * * * *", "a * * * *"]) expect(parseCron(bad)).toBeNull();
  });
  it("matches UTC times, with either-day semantics when both day fields are set", () => {
    expect(cronMatches(parseCron("30 3 * * *")!, new Date("2026-12-05T03:30:00Z"))).toBe(true);
    expect(cronMatches(parseCron("30 3 * * *")!, new Date("2026-12-05T03:31:00Z"))).toBe(false);
    // 2026-12-05 is a Saturday (6); day 1 of month OR Saturday.
    expect(cronMatches(parseCron("0 0 1 * 6")!, new Date("2026-12-05T00:00:00Z"))).toBe(true);
  });
  it("finds the next run", () => {
    expect(nextCronRun("0 3 * * *", new Date("2026-12-05T03:00:00Z"))?.toISOString()).toBe("2026-12-06T03:00:00.000Z");
    expect(nextCronRun("*/15 * * * *", new Date("2026-12-05T10:07:30Z"))?.toISOString()).toBe("2026-12-05T10:15:00.000Z");
    expect(nextCronRun("0 0 1 3 *", new Date("2026-12-05T00:00:00Z"))?.toISOString()).toBe("2027-03-01T00:00:00.000Z");
    expect(nextCronRun("bad", new Date())).toBeNull();
  });
  it("describes common schedules in words", () => {
    expect(describeCron("*/5 * * * *")).toBe("Every 5 minutes");
    expect(describeCron("0 3 * * *")).toBe("Daily at 03:00 UTC");
    expect(describeCron("15 * * * *")).toBe("Hourly at :15");
    expect(describeCron("0 9 * * 1-5")).toBe("Weekdays at 09:00 UTC");
  });
});

describe("jobs", () => {
  it("validates names, schedules and commands", () => {
    expect(validateJobs([{ name: "Report", schedule: "0  3 * * *", command: " node r.js " }])).toEqual({ ok: true, value: [{ name: "report", schedule: "0 3 * * *", command: "node r.js" }] });
    expect(validateJobs([{ name: "a", schedule: "0 3 * * *", command: "x" }, { name: "a", schedule: "0 3 * * *", command: "y" }])).toMatchObject({ error: "job_name_taken", index: 1 });
    expect(validateJobs([{ name: "-x", schedule: "0 3 * * *", command: "x" }])).toMatchObject({ error: "job_name_invalid" });
    expect(validateJobs([{ name: "x", schedule: "nope", command: "x" }])).toMatchObject({ error: "schedule_invalid" });
    expect(validateJobs([{ name: "x", schedule: "* * * * *", command: "" }])).toMatchObject({ error: "command_invalid" });
    expect(validateJobs(Array.from({ length: 11 }, (_, i) => ({ name: `j${i}`, schedule: "* * * * *", command: "x" })))).toMatchObject({ error: "too_many_jobs" });
  });
});

describe("app variables", () => {
  it("accepts scoped values and refuses reserved or unknown scopes", () => {
    expect(validateVariables({ "*": { API_URL: "x" }, env1: { LOG: "debug" } }, ["env1"])).toEqual({ ok: true, value: { "*": { API_URL: "x" }, env1: { LOG: "debug" } } });
    expect(validateVariables({ env2: { A: "x" } }, ["env1"])).toMatchObject({ error: "scope_invalid" });
    expect(validateVariables({ "*": { PORT: "1" } }, [])).toMatchObject({ error: "variable_key_reserved", key: "PORT" });
    expect(validateVariables({ "*": { V19_X: "1" } }, [])).toMatchObject({ error: "variable_key_reserved" });
    expect(validateVariables({ "*": { "1A": "1" } }, [])).toMatchObject({ error: "variable_key_invalid" });
    expect(validateVariables({ "*": { A: "x".repeat(4097) } }, [])).toMatchObject({ error: "variable_value_invalid" });
  });
  it("merges environment, app-wide and per-environment values in that order", () => {
    const merged = mergeConfig([["A", "env"], ["B", "env"], ["C", "env"]], { "*": { B: "app", D: "app" }, e1: { C: "e1" } }, "e1");
    expect(Object.fromEntries(merged)).toEqual({ A: "env", B: "app", C: "e1", D: "app" });
    expect(Object.fromEntries(mergeConfig([["A", "1"]], { e1: { A: "2" } }, null))).toEqual({ A: "1" });
  });
  it("reads stored variables defensively", () => {
    expect(variablesOf({ "*": { A: "1", PORT: "2", "bad key": "3", B: 4 } })).toEqual({ "*": { A: "1" } });
    expect(variablesOf(null)).toEqual({});
  });
});

describe("agent reports", () => {
  it("parses traffic and drops bad rows", () => {
    const t = parseTraffic([{ slot: "web-prod", requests: 10, status2xx: 9, status5xx: 1, p50Ms: 12, p95Ms: 80, bytesOut: 2048, topPaths: [{ path: "/api/:id", method: "GET", count: 7, errors: 1, p95Ms: 90 }, { path: "nope", method: "GET", count: 1 }], probeOk: true, probeMs: 5 }, { slot: "BAD" }]);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ requests: 10, status5xx: 1, status3xx: 0, p99Ms: null, probeOk: true, topPaths: [{ path: "/api/:id", count: 7 }] });
  });
  it("parses events and job results", () => {
    expect(parseEvents([{ slot: "web-prod", kind: "crashed", detail: "exit 137\n" }, { slot: "web-prod", kind: "nope" }])).toEqual([{ slot: "web-prod", rolloutId: null, kind: "crashed", detail: "exit 137 " }]);
    const j = parseJobResults([{ slot: "web-prod", name: "report", status: "succeeded", exitCode: 0, startedAt: "2026-12-05T03:00:00Z" }, { slot: "web-prod", name: "report", status: "weird" }]);
    expect(j).toHaveLength(1);
    expect(j[0].startedAt?.toISOString()).toBe("2026-12-05T03:00:00.000Z");
  });
});

describe("traffic summaries", () => {
  const p = (at: string, requests: number, s5: number, p95: number | null, probeOk: boolean | null) => ({ at, requests, status2xx: requests - s5, status3xx: 0, status4xx: 0, status5xx: s5, p50Ms: p95 === null ? null : p95 / 2, p95Ms: p95, bytesOut: requests * 100, probeOk, probeMs: probeOk ? 10 : null });
  it("weights latency by requests and counts uptime from checks", () => {
    const s = summarizeTraffic([p("2026-12-05T00:00:00Z", 100, 1, 100, true), p("2026-12-05T00:01:00Z", 300, 0, 200, true), p("2026-12-05T00:02:00Z", 0, 0, null, false)]);
    expect(s).toMatchObject({ requests: 400, p95Ms: 175, bytesOut: 40000, probes: 3, avgProbeMs: 10 });
    expect(s.errorRate).toBeCloseTo(0.0025);
    expect(s.uptime).toBeCloseTo(2 / 3);
    expect(summarizeTraffic([])).toMatchObject({ requests: 0, errorRate: null, uptime: null, p95Ms: null });
  });
  it("buckets samples for charts", () => {
    const from = new Date("2026-12-05T00:00:00Z"), to = new Date("2026-12-05T01:00:00Z");
    const b = bucketTraffic([p("2026-12-05T00:01:00Z", 10, 1, 100, true), p("2026-12-05T00:02:00Z", 30, 0, 200, false), p("2026-12-05T00:59:00Z", 5, 0, 50, true)], from, to, 4);
    expect(b).toHaveLength(4);
    expect(b[0]).toMatchObject({ requests: 40, status5xx: 1, p95Ms: 175, probeOk: false });
    expect(b[3]).toMatchObject({ requests: 5, probeOk: true });
    expect(b[1]).toMatchObject({ requests: 0, probeOk: null });
  });
  it("merges busiest paths", () => {
    const m = mergeTopPaths([[{ path: "/a", method: "GET", count: 5, errors: 1, p95Ms: 10 }], [{ path: "/a", method: "GET", count: 5, errors: 0, p95Ms: 30 }, { path: "/b", method: "POST", count: 3, errors: 0, p95Ms: null }]]);
    expect(m).toEqual([{ path: "/a", method: "GET", count: 10, errors: 1, p95Ms: 20 }, { path: "/b", method: "POST", count: 3, errors: 0, p95Ms: null }]);
  });
});

describe("describeLimits", () => {
  it("reads labels the agent reports", () => {
    expect(describeLimits("cpu=0.5;mem=256")).toBe("0.5 CPU, 256 MB memory");
    expect(describeLimits("cpu=none;mem=512")).toBe("no CPU limit, 512 MB memory");
    expect(describeLimits("cpu=none;mem=none")).toBe("No CPU or memory limit");
    expect(describeLimits("odd")).toBe("odd");
  });
});

describe("skip unchanged monorepo apps", () => {
  const commit = (files: string[]) => ({ added: [], removed: [], modified: files });
  it("deploys when the app's folder or a top-level file changed", () => {
    expect(pushTouchesRoot({ commits: [commit(["apps/web/page.tsx"])] }, "apps/web")).toBe("yes");
    expect(pushTouchesRoot({ commits: [commit(["apps/api/x.ts"]), commit(["package-lock.json"])] }, "apps/web")).toBe("yes");
    expect(pushTouchesRoot({ commits: [commit(["apps/api/x.ts"])] }, "")).toBe("yes");
  });
  it("skips only when every listed file is elsewhere", () => {
    expect(pushTouchesRoot({ commits: [commit(["apps/api/x.ts", "apps/webx/y.ts"])] }, "apps/web/")).toBe("no");
  });
  it("is unsure when GitHub's list may be incomplete", () => {
    expect(pushTouchesRoot({ commits: Array.from({ length: 20 }, () => commit(["apps/api/x.ts"])) }, "apps/web")).toBe("unknown");
    expect(pushTouchesRoot({ forced: true, commits: [commit(["apps/api/x.ts"])] }, "apps/web")).toBe("unknown");
    expect(pushTouchesRoot({ commits: [{ modified: ["apps/api/x.ts"] }] }, "apps/web")).toBe("unknown");
    expect(pushTouchesRoot({}, "apps/web")).toBe("unknown");
  });
});

describe("parseTraffic request log", () => {
  it("keeps well-formed lines and drops anything odd", () => {
    const [t] = parseTraffic([{ slot: "web-prod", requests: 3, requestLog: [
      { at: 1765170000000, method: "GET", path: "/api/:id", status: 502, ms: 1234, bytes: 10, kind: "error" },
      { at: 1765170000000, method: "get", path: "/x", status: 200, ms: 1, bytes: 1, kind: "sample" },
      { at: 1765170000000, method: "GET", path: "no-slash", status: 200, ms: 1, bytes: 1, kind: "sample" },
      { at: 1765170000000, method: "GET", path: "/y", status: 200, ms: 1, bytes: 1, kind: "everything" },
      { at: "now", method: "GET", path: "/z", status: 200, ms: 1, bytes: 1, kind: "sample" },
      { at: 1765170000000, method: "POST", path: "/ok\u0000", status: 404, ms: null, bytes: -5, kind: "client" },
    ] }]);
    expect(t!.requestLog).toEqual([
      { at: 1765170000000, method: "GET", path: "/api/:id", status: 502, ms: 1234, bytes: 10, kind: "error" },
      { at: 1765170000000, method: "POST", path: "/ok", status: 404, ms: null, bytes: 0, kind: "client" },
    ]);
    expect(parseTraffic([{ slot: "web-prod" }])[0]).not.toHaveProperty("requestLog");
  });
});

describe("previousCronRun", () => {
  it("finds the latest due minute at or before a time", () => {
    expect(previousCronRun("0 3 * * *", new Date("2026-12-09T03:00:30Z"))).toEqual(new Date("2026-12-09T03:00:00Z"));
    expect(previousCronRun("0 3 * * *", new Date("2026-12-09T02:59:00Z"))).toEqual(new Date("2026-12-08T03:00:00Z"));
    expect(previousCronRun("*/15 * * * *", new Date("2026-12-09T10:44:00Z"))).toEqual(new Date("2026-12-09T10:30:00Z"));
  });
  it("gives null past its look-back or for a bad schedule", () => {
    expect(previousCronRun("0 0 1 1 *", new Date("2026-12-09T00:00:00Z"))).toBeNull();
    expect(previousCronRun("nope", new Date())).toBeNull();
  });
});
