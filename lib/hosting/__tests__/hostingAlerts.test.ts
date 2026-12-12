import { describe, expect, it } from "vitest";
import {
  missedJobs, jobMissedSummary, JOB_MISSED_GRACE_MS,
  applyAlertInput, failingJobs, jobFailedSummary, DEFAULT_SETTINGS, deployLiveSummary, destinationHint, environmentWatched, evaluateSamples, isPrivateAddress, renderAlert, ruleEnabled, slackUrlOk, storedSettingsOf, webhookUrlOk,
  type AlertSample,
} from "../hostingAlerts";

const ok = (requests: number, errors = 0, p95: number | null = 100): AlertSample => ({ requests, status5xx: errors, p95Ms: p95, probeOk: true });
const rules = { ...DEFAULT_SETTINGS.rules, errorRatePct: 5, p95Ms: 800 };

describe("storedSettingsOf", () => {
  it("defaults to email on, sensible rules and all environments", () => {
    const s = storedSettingsOf(null);
    expect(s.email).toBe(true);
    expect(s.rules).toEqual({ down: true, crashes: true, deployFailed: true, newErrors: true, releaseWorse: true, deploySucceeded: false, jobFailed: true, jobMissed: true, diskLow: true, errorRatePct: 5, p95Ms: null, monthlyRequests: null, monthlyGb: null });
    expect(s.environments).toBe("all");
  });
  it("turns new-error alerts on for settings saved before they existed, and keeps them off once turned off", () => {
    expect(storedSettingsOf({ rules: { down: false } }).rules.newErrors).toBe(true);
    expect(storedSettingsOf({ rules: { newErrors: false } }).rules.newErrors).toBe(false);
    const r = applyAlertInput(storedSettingsOf(null), { rules: { newErrors: false } });
    expect(r.ok && r.settings.rules.newErrors).toBe(false);
  });
  it("keeps an explicit null threshold (rule off) and ignores junk", () => {
    const s = storedSettingsOf({ email: false, environments: "weird", rules: { errorRatePct: null, p95Ms: -3, down: "yes" } });
    expect(s.email).toBe(false);
    expect(s.environments).toBe("all");
    expect(s.rules.errorRatePct).toBeNull();
    expect(s.rules.p95Ms).toBeNull();
    expect(s.rules.down).toBe(true);
  });
});

describe("destinations", () => {
  it("accepts only real Slack incoming webhook URLs", () => {
    expect(slackUrlOk("https://hooks.slack.com/services/T000/B000/abcDEF123")).toBe(true);
    expect(slackUrlOk("http://hooks.slack.com/services/T000/B000/abc")).toBe(false);
    expect(slackUrlOk("https://hooks.slack.com.evil.io/services/T/B/c")).toBe(false);
  });
  it("refuses webhooks to private, local or credentialed targets", () => {
    expect(webhookUrlOk("https://example.com/hooks/v19")).toBe(true);
    for (const bad of ["http://example.com/x", "https://localhost/x", "https://10.0.0.4/x", "https://169.254.169.254/latest", "https://[::1]/x", "https://u:p@example.com/x", "https://example.com:8443/x", "https://db.internal/x", "https://printer.local/x", "https://intranet/x"]) {
      expect(webhookUrlOk(bad), bad).toBe(false);
    }
  });
  it("knows private address ranges", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "100.64.0.1", "169.254.1.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) expect(isPrivateAddress(a), a).toBe(false);
  });
  it("hints at a saved URL without showing it", () => {
    expect(destinationHint("https://hooks.slack.com/services/T000/B000/abcDEF123")).toBe("hooks.slack.com/…/F123");
    expect(destinationHint(null)).toBeNull();
  });
});

describe("applyAlertInput", () => {
  const current = storedSettingsOf(null);
  it("keeps saved URLs unless replaced, and removes them with null", () => {
    const withSlack = { ...current, slackUrl: "https://hooks.slack.com/services/T/B/c" };
    const kept = applyAlertInput(withSlack, { email: false });
    expect(kept.ok && kept.settings.slackUrl).toBe("https://hooks.slack.com/services/T/B/c");
    const removed = applyAlertInput(withSlack, { slackUrl: null });
    expect(removed.ok && removed.settings.slackUrl).toBeNull();
  });
  it("asks for a new signing secret when a webhook is added, changed or rotated", () => {
    const added = applyAlertInput(current, { webhookUrl: "https://example.com/h" });
    expect(added.ok && added.newWebhookSecret).toBe(true);
    const saved = { ...current, webhookUrl: "https://example.com/h", webhookSecret: "s" };
    const same = applyAlertInput(saved, { webhookUrl: "https://example.com/h" });
    expect(same.ok && same.newWebhookSecret).toBe(false);
    const rotated = applyAlertInput(saved, { rotateWebhookSecret: true });
    expect(rotated.ok && rotated.newWebhookSecret).toBe(true);
    const gone = applyAlertInput(saved, { webhookUrl: "" });
    expect(gone.ok && gone.settings.webhookSecret).toBeNull();
  });
  it("validates thresholds and destinations", () => {
    expect(applyAlertInput(current, { slackUrl: "https://example.com" })).toEqual({ ok: false, error: "invalid_slack_url" });
    expect(applyAlertInput(current, { webhookUrl: "https://127.0.0.1/x" })).toEqual({ ok: false, error: "invalid_webhook_url" });
    expect(applyAlertInput(current, { rules: { errorRatePct: 0 } })).toEqual({ ok: false, error: "invalid_threshold" });
    expect(applyAlertInput(current, { rules: { p95Ms: 10.5 } })).toEqual({ ok: false, error: "invalid_threshold" });
    const off = applyAlertInput(current, { rules: { errorRatePct: null, p95Ms: 1200 } });
    expect(off.ok && off.settings.rules).toMatchObject({ errorRatePct: null, p95Ms: 1200 });
  });
});

describe("environments and rules", () => {
  it("filters by tier", () => {
    expect(environmentWatched("all", "dev")).toBe(true);
    expect(environmentWatched("not_dev", "dev")).toBe(false);
    expect(environmentWatched("not_dev", "stage")).toBe(true);
    expect(environmentWatched("production", "stage")).toBe(false);
    expect(environmentWatched("production", "prod")).toBe(true);
  });
  it("maps kinds to rules", () => {
    expect(ruleEnabled({ ...rules, crashes: false }, "out_of_memory")).toBe(false);
    expect(ruleEnabled({ ...rules, p95Ms: null }, "slow")).toBe(false);
    expect(ruleEnabled(rules, "new_error")).toBe(true);
    expect(ruleEnabled({ ...rules, newErrors: false }, "new_error")).toBe(false);
    expect(ruleEnabled(rules, "release_worse")).toBe(true);
    expect(ruleEnabled({ ...rules, releaseWorse: false }, "release_worse")).toBe(false);
    expect(storedSettingsOf({ rules: { newErrors: false } }).rules.releaseWorse).toBe(true);
  });
});

describe("evaluateSamples", () => {
  it("fires down after two failed checks, not one, and resolves on the next good one", () => {
    const one = evaluateSamples([ok(10), { ...ok(10), probeOk: false }], rules, new Set());
    expect(one.fire).toEqual([]);
    const two = evaluateSamples([ok(10), { ...ok(0), probeOk: false }, { ...ok(0), probeOk: false }], rules, new Set());
    expect(two.fire.map((f) => f.kind)).toEqual(["down"]);
    const back = evaluateSamples([{ ...ok(0), probeOk: false }, ok(10)], rules, new Set(["down"]));
    expect(back.resolve.map((r) => r.kind)).toEqual(["down"]);
  });
  it("does not fire twice while open", () => {
    const r = evaluateSamples([{ ...ok(0), probeOk: false }, { ...ok(0), probeOk: false }], rules, new Set(["down"]));
    expect(r.fire).toEqual([]);
  });
  it("needs enough requests before judging the error rate", () => {
    expect(evaluateSamples([ok(10, 9)], rules, new Set()).fire).toEqual([]);
    const spike = evaluateSamples([ok(100, 2), ok(100, 20)], rules, new Set());
    expect(spike.fire.map((f) => f.kind)).toEqual(["error_rate"]);
    expect(spike.fire[0].summary).toContain("11% of 200 requests");
  });
  it("resolves the error rate once back under the threshold, or when the rule is turned off", () => {
    expect(evaluateSamples([ok(200, 2)], rules, new Set(["error_rate"])).resolve.map((r) => r.kind)).toEqual(["error_rate"]);
    expect(evaluateSamples([ok(200, 50)], { ...rules, errorRatePct: null }, new Set(["error_rate"])).resolve.map((r) => r.kind)).toEqual(["error_rate"]);
  });
  it("weights p95 by requests", () => {
    const slow = evaluateSamples([ok(90, 0, 1000), ok(10, 0, 100)], rules, new Set());
    expect(slow.fire.map((f) => f.kind)).toEqual(["slow"]);
    expect(slow.fire[0].summary).toContain("p95 910 ms");
    const fine = evaluateSamples([ok(10, 0, 1000), ok(90, 0, 100)], rules, new Set(["slow"]));
    expect(fine.resolve.map((r) => r.kind)).toEqual(["slow"]);
  });
  it("only looks at the last five samples", () => {
    const old = [ok(1000, 900), ok(100), ok(100), ok(100), ok(100), ok(100)];
    expect(evaluateSamples(old, rules, new Set()).fire).toEqual([]);
  });
});

describe("renderAlert", () => {
  const base = { id: "a1", kind: "down" as const, appName: "Acme <Web>", environmentName: "Production", summary: "x < y & z", url: "https://v19.test/a", at: new Date("2026-12-05T10:00:00Z") };
  it("escapes HTML and Slack control characters", () => {
    const r = renderAlert({ ...base, state: "firing" });
    expect(r.subject).toBe("Acme <Web>: Production is down");
    expect(r.html).toContain("Acme &lt;Web&gt;");
    expect(r.slack.text).toContain("x &lt; y &amp; z");
    expect(r.webhook).toMatchObject({ type: "hosting.alert", kind: "down", state: "firing", environment: "Production", test: false });
  });
  it("words resolutions, failed deploys and tests", () => {
    expect(renderAlert({ ...base, state: "resolved" }).subject).toBe("Resolved: Acme <Web> Production is healthy again");
    expect(renderAlert({ ...base, kind: "deploy_failed", state: "notice" }).subject).toBe("Acme <Web>: Production deploy failed");
    expect(renderAlert({ ...base, state: "firing", test: true }).subject.startsWith("[Test] ")).toBe(true);
  });
});

describe("a deploy goes live", () => {
  it("is off by default and switches on like the other rules", () => {
    expect(storedSettingsOf(null).rules.deploySucceeded).toBe(false);
    expect(ruleEnabled(storedSettingsOf(null).rules, "deploy_succeeded")).toBe(false);
    const r = applyAlertInput(storedSettingsOf(null), { rules: { deploySucceeded: true } });
    expect(r.ok && r.settings.rules.deploySucceeded).toBe(true);
    expect(r.ok && ruleEnabled(r.settings.rules, "deploy_succeeded")).toBe(true);
    expect(storedSettingsOf({ rules: { deploySucceeded: true } }).rules.deploySucceeded).toBe(true);
  });
  it("says the commit, the branch and how it went live", () => {
    expect(deployLiveSummary({ commitSha: "abcdef1234", branch: "main" })).toBe("Commit abcdef1 from main is live and serves all traffic. The previous version stopped.");
    expect(deployLiveSummary({ commitSha: "abcdef1234", branch: null, gradual: true })).toBe("Commit abcdef1 finished its gradual rollout and now serves all traffic.");
    expect(deployLiveSummary({ commitSha: "abcdef1234", branch: "main", rollback: true })).toBe("Commit abcdef1 from main is live again after a rollback. It serves all traffic.");
  });
  it("reads as good news everywhere", () => {
    const m = renderAlert({ id: "a1", kind: "deploy_succeeded", state: "notice", appName: "Shop", environmentName: "Production", summary: "Commit abcdef1 is live.", url: "https://x/y", at: new Date("2026-12-09T10:00:00Z") });
    expect(m.subject).toBe("Shop: Production deployed");
    expect(m.slack.text.startsWith(":white_check_mark:")).toBe(true);
    expect(m.webhook).toMatchObject({ type: "hosting.alert", kind: "deploy_succeeded", state: "notice" });
  });
});

describe("a job fails", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 9, 10, m));
  it("is on by default and can be switched off", () => {
    expect(storedSettingsOf(null).rules.jobFailed).toBe(true);
    expect(ruleEnabled({ ...storedSettingsOf(null).rules, jobFailed: false }, "job_failed")).toBe(false);
    expect(ruleEnabled(storedSettingsOf(null).rules, "job_failed")).toBe(true);
  });
  it("lists jobs whose latest finished run failed", () => {
    expect(failingJobs([
      { name: "report", status: "failed", finishedAt: at(1) },
      { name: "report", status: "succeeded", finishedAt: at(5) },
      { name: "cleanup", status: "succeeded", finishedAt: at(1) },
      { name: "cleanup", status: "failed", finishedAt: at(6) },
      { name: "sync", status: "failed", finishedAt: at(2) },
    ])).toEqual(["cleanup", "sync"]);
  });
  it("ignores runs still going or without an end", () => {
    expect(failingJobs([
      { name: "report", status: "failed", finishedAt: at(1) },
      { name: "report", status: "running", finishedAt: null },
      { name: "x", status: "requested", finishedAt: at(3) },
    ])).toEqual(["report"]);
    expect(failingJobs([])).toEqual([]);
  });
  it("names the job, exit code and how it ran, never its output", () => {
    expect(jobFailedSummary({ name: "nightly-report", exitCode: 1, trigger: "schedule" })).toBe("Job nightly-report failed (exit 1, scheduled run). Its log is on the Jobs tab.");
    expect(jobFailedSummary({ name: "seed", exitCode: null, trigger: "manual" })).toBe("Job seed failed (no exit code, run by hand). Its log is on the Jobs tab.");
  });
  it("renders with the job failed title", () => {
    const m = renderAlert({ id: "a1", kind: "job_failed", state: "firing", appName: "web", environmentName: "Production", summary: "Job x failed (exit 2, scheduled run).", url: "https://v19.test/x", at: at(0) });
    expect(m.subject).toContain("job failed");
    expect(m.webhook.kind).toBe("job_failed");
  });
  it("saves the switch", () => {
    const r = applyAlertInput(storedSettingsOf(null), { rules: { jobFailed: false } });
    expect(r.ok && r.settings.rules.jobFailed).toBe(false);
  });
});

describe("a job does not start", () => {
  const saved = new Date("2026-12-01T00:00:00Z");
  const nightly = { name: "nightly", schedule: "0 3 * * *" };
  it("counts a due run with no start after the grace period", () => {
    const now = new Date("2026-12-09T03:11:00Z");
    const last = new Map([["nightly", new Date("2026-12-08T03:00:04Z")]]);
    expect(missedJobs([nightly], last, now, saved)).toEqual([{ name: "nightly", expectedAt: new Date("2026-12-09T03:00:00Z") }]);
  });
  it("waits the grace period before judging", () => {
    const last = new Map([["nightly", new Date("2026-12-08T03:00:04Z")]]);
    expect(JOB_MISSED_GRACE_MS).toBe(600_000);
    expect(missedJobs([nightly], last, new Date("2026-12-09T03:09:00Z"), saved)).toEqual([]);
  });
  it("is satisfied by a start at or after its time, with a minute of clock slack", () => {
    const now = new Date("2026-12-09T03:30:00Z");
    expect(missedJobs([nightly], new Map([["nightly", new Date("2026-12-09T03:00:20Z")]]), now, saved)).toEqual([]);
    expect(missedJobs([nightly], new Map([["nightly", new Date("2026-12-09T02:59:30Z")]]), now, saved)).toEqual([]);
  });
  it("never judges a run due before the app was last saved", () => {
    const now = new Date("2026-12-09T03:30:00Z");
    expect(missedJobs([nightly], new Map(), now, new Date("2026-12-09T03:05:00Z"))).toEqual([]);
    expect(missedJobs([nightly], new Map(), now, saved).map((m) => m.name)).toEqual(["nightly"]);
  });
  it("checks every job and sorts them by name", () => {
    const now = new Date("2026-12-09T12:20:00Z");
    const jobs = [{ name: "warm", schedule: "*/5 * * * *" }, { name: "beta", schedule: "0 * * * *" }];
    const last = new Map([["warm", new Date("2026-12-09T12:10:01Z")]]);
    expect(missedJobs(jobs, last, now, saved)).toEqual([{ name: "beta", expectedAt: new Date("2026-12-09T12:00:00Z") }]);
  });
  it("says which job, when, and how long the server has been silent", () => {
    const one = [{ name: "nightly", expectedAt: new Date("2026-12-09T03:00:00Z") }];
    expect(jobMissedSummary(one, 1)).toBe("Job nightly did not start at 03:00 UTC. The Jobs tab shows its runs.");
    expect(jobMissedSummary(one, 42)).toBe("Job nightly did not start at 03:00 UTC. Its server last checked in 42 minutes ago. The Jobs tab shows its runs.");
    expect(jobMissedSummary([...one, { name: "x", expectedAt: one[0].expectedAt }, { name: "y", expectedAt: one[0].expectedAt }], 180)).toBe("Job nightly did not start at 03:00 UTC (and 2 more jobs). Its server last checked in 3 hours ago. The Jobs tab shows its runs.");
  });
});
