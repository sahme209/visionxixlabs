// @vitest-environment node
import { describe, expect, it } from "vitest";
import { comparisonsForTimeline, latestComparisons, metricComparisonLine, normalizeWatchVerification, watchVerificationGaps, watchVerificationLine, windowText, MAX_PACK_COMPARISONS, type PackMetricComparison, type PackWatchAction } from "../watchVerification";
import { buildReleaseEvidencePack, evidenceDigest } from "../releaseEvidencePack";
import { packCsvFiles, verifyMarkdown } from "../evidencePackFiles";

const SHA = "b".repeat(40);
const deploy = { id: "d1", environment: "Production", environmentTier: "prod", sourceRef: "main", triggeredByUserId: "u1", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "not_started", branchPolicyId: "bp", pullRequestUrl: null, workflowUrl: null, configDigest: "cfg", createdAt: "2026-12-09T09:00:00.000Z", completedAt: "2026-12-09T09:04:00.000Z" };

const cmp = (over: Partial<PackMetricComparison> = {}): PackMetricComparison => ({
  at: "2026-12-09T09:15:00.000Z", deployment: "d1", canaryRollout: null, subject: "release", environment: "Production", service: "web", check: "Error rate",
  provider: "prometheus", query: "sum(rate(http_errors_total[5m]))", direction: "lower_is_better",
  currentWindow: { from: "2026-12-09T09:04:00.000Z", to: "2026-12-09T09:15:00.000Z" }, baselineWindow: { from: "2026-12-09T08:34:00.000Z", to: "2026-12-09T09:04:00.000Z" },
  current: 1, baseline: 1, changePercent: 0, verdict: "pass", reason: "Error rate: 1, was 1, no worse.", ...over,
});
const rolledBack: PackWatchAction = { at: "2026-12-09T09:21:00.000Z", deployment: "d1", environment: "Production", service: "web", action: "rollback", outcome: "rollback_started", rollbackDeployment: "d0rb", detail: null };

const packWith = (watchVerification?: Parameters<typeof buildReleaseEvidencePack>[0]["watchVerification"]) =>
  buildReleaseEvidencePack({ organizationId: "org1", repositoryFullName: "acme/web", commitSha: SHA, generatedAt: "2026-12-09T10:00:00.000Z", deployments: [deploy], checkResults: [], auditEvents: [], ...(watchVerification ? { watchVerification } : {}) });

describe("each comparison as evidence", () => {
  it("says what was compared: check, source, both windows, values and the verdict", () => {
    const line = metricComparisonLine(cmp({ verdict: "failing", current: 2, baseline: 1, changePercent: 100, reason: "Error rate: 2, was 1, 100% worse (fails at 50%)." }));
    expect(line).toBe("V19 Watch, web, Error rate (Prometheus or Grafana) for the release in Production: Much worse. Error rate: 2, was 1, 100% worse (fails at 50%). Compared 2026-12-09 09:04–09:15 UTC with 2026-12-09 08:34–09:04 UTC.");
  });

  it("says when the windows were not kept instead of guessing them", () => {
    const line = metricComparisonLine(cmp({ provider: null, query: null, currentWindow: null, baselineWindow: null }));
    expect(line).toContain("were not kept for this comparison");
    expect(line).not.toContain("(Prometheus");
  });

  it("names a canary as the canary", () => {
    expect(metricComparisonLine(cmp({ subject: "canary", deployment: null, canaryRollout: "ro1" }))).toContain("for the canary in Production");
  });

  it("writes windows across midnight in full", () => {
    expect(windowText({ from: "2026-12-08T23:50:00.000Z", to: "2026-12-09T00:20:00.000Z" })).toBe("2026-12-08T23:50:00.000Z to 2026-12-09T00:20:00.000Z");
  });
});

describe("timeline and latest", () => {
  it("lists the first comparison of each check and each change of verdict, not every five-minute run", () => {
    const runs = [cmp({ at: "2026-12-09T09:10:00.000Z" }), cmp({ at: "2026-12-09T09:15:00.000Z" }), cmp({ at: "2026-12-09T09:20:00.000Z", verdict: "failing" }), cmp({ at: "2026-12-09T09:25:00.000Z", verdict: "failing" }), cmp({ at: "2026-12-09T09:10:00.000Z", check: "p95 latency" })];
    expect(comparisonsForTimeline(runs).map((c) => `${c.check}@${c.at.slice(11, 16)}:${c.verdict}`)).toEqual(["Error rate@09:10:pass", "p95 latency@09:10:pass", "Error rate@09:20:failing"]);
    expect(latestComparisons(runs).map((c) => `${c.check}:${c.verdict}`)).toEqual(["Error rate:failing", "p95 latency:pass"]);
  });

  it("keeps the newest comparisons when over the cap, oldest first", () => {
    const many = Array.from({ length: MAX_PACK_COMPARISONS + 3 }, (_, i) => cmp({ at: new Date(Date.UTC(2026, 11, 9, 9) + i * 60_000).toISOString() }));
    const kept = normalizeWatchVerification({ comparisons: [...many].reverse(), actions: [], readable: true }).comparisons;
    expect(kept).toHaveLength(MAX_PACK_COMPARISONS);
    expect(kept[0]!.at).toBe(many[3]!.at);
  });
});

describe("gaps", () => {
  it("a release whose latest comparison was much worse is a gap, with what Watch did", () => {
    expect(watchVerificationGaps({ comparisons: [cmp(), cmp({ at: "2026-12-09T09:20:00.000Z", verdict: "failing" })], actions: [rolledBack], readable: true })).toEqual([
      "Error rate (web) was much worse after the release in Production at its last comparison. Watch started a rollback (deployment d0rb).",
    ]);
    expect(watchVerificationGaps({ comparisons: [cmp({ verdict: "failing" })], actions: [], readable: true })[0]).toContain("No Watch action is recorded for it.");
  });

  it("not known is a gap, never a pass; a recovered check is no gap", () => {
    expect(watchVerificationGaps({ comparisons: [cmp({ verdict: "unknown", reason: "Error rate: V19 couldn't read the metric (prometheus_api_failed:401)." })], actions: [], readable: true })[0]).toContain("could not judge Error rate (web) for the release in Production");
    expect(watchVerificationGaps({ comparisons: [cmp({ verdict: "failing" }), cmp({ at: "2026-12-09T09:30:00.000Z" })], actions: [], readable: true })).toEqual([]);
  });

  it("canaries are not gaps here (their outcome is the rollout); unreadable is a gap", () => {
    expect(watchVerificationGaps({ comparisons: [cmp({ subject: "canary", deployment: null, canaryRollout: "ro1", verdict: "failing" })], actions: [], readable: true })).toEqual([]);
    expect(watchVerificationGaps({ comparisons: [], actions: [], readable: false })[0]).toContain("could not be read when this pack was made");
  });

  it("summary line counts the latest verdict per check", () => {
    expect(watchVerificationLine({ comparisons: [cmp(), cmp({ at: "2026-12-09T09:20:00.000Z", verdict: "failing" }), cmp({ check: "p95 latency" })], actions: [rolledBack], readable: true })).toBe("3 comparisons by 2 checks (latest: 1 in line, 1 much worse); 1 Watch action");
    expect(watchVerificationLine({ comparisons: [], actions: [], readable: true })).toBe("none recorded for this commit");
  });
});

describe("in the signed release evidence pack", () => {
  it("is covered by the digest, adds timeline entries, gaps, VERIFY.md section and two CSV files", () => {
    const { pack, digest } = packWith({ comparisons: [cmp(), cmp({ at: "2026-12-09T09:20:00.000Z", verdict: "failing", current: 2, changePercent: 100, reason: "Error rate: 2, was 1, 100% worse (fails at 50%)." })], actions: [rolledBack], readable: true });
    expect(pack.watchVerification!.comparisons).toHaveLength(2);
    expect(pack.summary.metricComparisons).toBe(2);
    expect(pack.timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(["watch.metric_pass", "watch.metric_failing", "watch.rollback_started"]));
    expect(pack.gaps).toContain("Error rate (web) was much worse after the release in Production at its last comparison. Watch started a rollback (deployment d0rb).");
    // Changing what was compared changes the digest.
    const edited = JSON.parse(JSON.stringify(pack));
    edited.watchVerification.comparisons[0].query = "something else";
    expect(evidenceDigest(edited)).not.toBe(digest);
    const md = verifyMarkdown(pack, digest, null);
    expect(md).toContain("## Why it stayed live or was rolled back (V19 Watch)");
    expect(md).toContain("V19 Watch metric and log comparisons with the release before: 2 comparisons by 1 check (latest: 1 much worse); 1 Watch action");
    const csv = packCsvFiles(pack);
    expect(csv["metric-checks.csv"].split("\r\n")[1]).toContain("sum(rate(http_errors_total[5m]))");
    expect(csv["metric-checks.csv"].split("\r\n")[1]).toContain("2026-12-09T08:34:00.000Z");
    expect(csv["watch-actions.csv"]).toContain("rollback_started");
  });

  it("is absent from packs that didn't read it, so older packs keep their digest", () => {
    const { pack } = packWith();
    expect(pack.watchVerification).toBeUndefined();
    expect(pack.summary).not.toHaveProperty("metricComparisons");
    expect(verifyMarkdown(pack, "x", null)).not.toContain("V19 Watch metric");
  });
});
