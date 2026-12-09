// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildReleaseServices, flipsDuringRelease, incidentSourceOf, releaseServiceGaps, runnerTestLine, type PackRunnerTest } from "../releaseServices";
import { buildReleaseEvidencePack } from "../releaseEvidencePack";
import { packCsvFiles, verifyMarkdown } from "../evidencePackFiles";

const passed: PackRunnerTest = { jobId: "j1", status: "succeeded", attempt: 1, earlierAttempts: 0, earlierFailed: 0, flaky: false, finishedAt: "2026-12-09T08:00:00.000Z", durationMs: 92_000, reason: null };
const flaky: PackRunnerTest = { ...passed, attempt: 2, earlierAttempts: 1, earlierFailed: 1, flaky: true };
const failed: PackRunnerTest = { ...passed, status: "failed", reason: "npm test exited 1" };

const SHA = "a".repeat(40);
const deploy = { id: "d1", environment: "Production", environmentTier: "prod", sourceRef: "main", triggeredByUserId: "u1", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "not_started", branchPolicyId: "bp", pullRequestUrl: null, workflowUrl: null, configDigest: "cfg", createdAt: "2026-12-09T09:00:00.000Z", completedAt: "2026-12-09T09:04:00.000Z" };
const packWith = (v19Services?: Parameters<typeof buildReleaseEvidencePack>[0]["v19Services"], checkResults: Parameters<typeof buildReleaseEvidencePack>[0]["checkResults"] = []) =>
  buildReleaseEvidencePack({ organizationId: "org1", repositoryFullName: "acme/web", commitSha: SHA, generatedAt: "2026-12-09T10:00:00.000Z", deployments: [deploy], checkResults, auditEvents: [], ...(v19Services ? { v19Services } : {}) }).pack;

describe("one line per V19 service", () => {
  it("lists every service in a fixed order, even when nothing was recorded", () => {
    const s = buildReleaseServices({ deployments: 1, setUp: { runner: true, secrets: true, flags: true, watch: true, onCall: true } });
    expect(s.lines.map((l) => l.name)).toEqual(["V19 Runner", "V19 Secrets", "V19 Flags", "V19 Watch", "V19 On-call"]);
    expect(s.lines.every((l) => l.state === "none")).toBe(true);
  });

  it("says a service isn't set up instead of calling it missing evidence, and never blames the outside tool", () => {
    const s = buildReleaseServices({ deployments: 1, setUp: { runner: false, secrets: false, flags: false, watch: false, onCall: false } });
    expect(s.lines.every((l) => l.state === "not_set_up")).toBe(true);
    expect(s.lines[0]!.line).toContain("ran outside V19");
    expect(s.lines.map((l) => l.line).join(" ")).not.toMatch(/missing|wrong|risk/i);
    expect(releaseServiceGaps(s, true)).toEqual([]);
  });

  it("says V19 could not tell when the set-up read failed or the section was unreadable, never 'nothing'", () => {
    const s = buildReleaseServices({ deployments: 1, setUp: {}, unreadable: ["secrets"] });
    expect(s.lines.every((l) => l.state === "unknown")).toBe(true);
    expect(releaseServiceGaps(s, true)[0]).toContain("could not read V19 Runner, V19 Secrets, V19 Flags, V19 Watch, V19 On-call");
  });

  it("an unreadable section stays unknown even when its set-up is known", () => {
    const s = buildReleaseServices({ deployments: 1, setUp: { secrets: true }, unreadable: ["secrets"] });
    expect(s.lines.find((l) => l.service === "secrets")!.state).toBe("unknown");
  });
});

describe("what each service recorded", () => {
  it("names secret versions, never values, and dedupes repeated reads", () => {
    const s = buildReleaseServices({ deployments: 1, secretsRead: [
      { executionId: "d1", environment: "Production", name: "DB_URL", version: 4, readBy: "deploy", at: "2026-12-09T09:01:00.000Z" },
      { executionId: "d1", environment: "Production", name: "DB_URL", version: 4, readBy: "deploy", at: "2026-12-09T09:02:00.000Z" },
    ] });
    const line = s.lines.find((l) => l.service === "secrets")!;
    expect(line.state).toBe("recorded");
    expect(line.line).toContain("1 secret version from V19 Secrets: DB_URL v4");
    expect(line.line).toContain("never values");
  });

  it("calls a pass after a failure on the same commit flaky, never a clean pass", () => {
    expect(runnerTestLine(passed)).toBe("Tests passed in 92 s.");
    expect(runnerTestLine(flaky)).toBe("Tests passed on attempt 2 after 1 earlier attempt failed on this same commit (flaky, not a clean pass).");
    expect(runnerTestLine(failed)).toBe("Tests failed: npm test exited 1");
  });

  it("uses the latest attempt and counts watch checks and paged incidents", () => {
    const s = buildReleaseServices({ deployments: 1, runnerTests: [flaky],
      watch: [{ executionId: "d1", service: "web", environment: "Production", checks: 12, failed: 2, firstAt: "2026-12-09T09:05:00.000Z", lastAt: "2026-12-09T10:00:00.000Z" }],
      incidents: [{ id: "grdinc_x", executionId: "d1", environment: "Production", source: "production_guard", severity: "high", status: "open", title: "web failing", openedAt: "2026-12-09T09:30:00.000Z", paged: true, acknowledgedAt: null }] });
    expect(s.lines.find((l) => l.service === "watch")!.line).toBe("V19 Watch ran 12 health checks against these deployments; 2 failed.");
    expect(s.lines.find((l) => l.service === "on_call")!.line).toBe("1 incident opened on these deployments, 1 paged someone on call.");
  });

  it("knows each incident source by its id", () => {
    expect(incidentSourceOf("grdinc_1")).toBe("production_guard");
    expect(incidentSourceOf("depinc_1")).toBe("failed_deployment");
    expect(incidentSourceOf("ck123")).toBe("reported");
  });
});

describe("flags flipped while this commit was live", () => {
  const at = (iso: string) => new Date(iso);
  const deploys = [
    { id: "ours", environmentId: "prod", createdAt: at("2026-12-09T09:00:00Z"), completedAt: at("2026-12-09T09:04:00Z") },
    { id: "next", environmentId: "prod", createdAt: at("2026-12-09T15:00:00Z"), completedAt: at("2026-12-09T15:05:00Z") },
  ];
  const flip = (id: string, iso: string, environmentId = "prod") => ({ id, environmentId, startedAt: at(iso), createdAt: at(iso) });

  it("counts flips from the deploy until the next deploy there, and nothing before or after", () => {
    const got = flipsDuringRelease([flip("before", "2026-12-09T08:00:00Z"), flip("during", "2026-12-09T12:00:00Z"), flip("after-next", "2026-12-09T16:00:00Z"), flip("other-env", "2026-12-09T12:00:00Z", "stage")], deploys, new Set(["ours"]));
    expect(got.map((f) => [f.id, f.duringDeployment])).toEqual([["during", "ours"]]);
  });

  it("stops at 24 hours when nothing else was deployed", () => {
    const got = flipsDuringRelease([flip("day-later", "2026-12-10T10:00:00Z"), flip("same-day", "2026-12-10T08:00:00Z")], [deploys[0]!], new Set(["ours"]));
    expect(got.map((f) => f.id)).toEqual(["same-day"]);
  });
});

describe("in the release evidence pack", () => {
  it("counts V19 Runner tests as test evidence, so the 'no check results' gap goes away", () => {
    expect(packWith(undefined).gaps).toContain("No deployment check results were reported by CI for this commit.");
    const pack = packWith({ runnerTests: [passed], setUp: { runner: true } });
    expect(pack.gaps).not.toContain("No deployment check results were reported by CI for this commit.");
    expect(pack.timeline.some((t) => t.kind === "runner.tested")).toBe(true);
  });

  it("records a deploy of a commit whose tests failed, or passed only flakily, as a gap", () => {
    expect(packWith({ runnerTests: [failed] }).gaps).toContain("This commit was deployed although its latest V19 Runner test run failed.");
    expect(packWith({ runnerTests: [flaky] }).gaps.some((g) => g.includes("flaky"))).toBe(true);
  });

  it("keeps older packs (no services read) unchanged in shape", () => {
    expect("v19Services" in packWith(undefined)).toBe(false);
  });

  it("is in VERIFY.md and its own CSV", () => {
    const pack = packWith({ runnerTests: [passed], setUp: { secrets: false } });
    expect(verifyMarkdown(pack, "d".repeat(64), null)).toContain("## Across V19\n\n- V19 Runner: Tests passed in 92 s.");
    expect(packCsvFiles(pack)["v19-services.csv"]).toContain("V19 Secrets,not_set_up,");
  });
});
