import { describe, expect, it } from "vitest";
import { buildChangeReport } from "../changeReport";
import { buildRegulatorPack, regulatorGuardDecision, regulatorPackCsv, type GuardDecisionRow } from "../regulatorPack";

const at = (d: string, t = "10:00:00") => new Date(`2026-11-${d}T${t}Z`);
const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40), D = "d".repeat(40);
const base = { repository: "acme/api", environment: "Production", environmentId: "env_p", tier: "prod", sourceRef: "main", triggeredBy: "dev@acme.test", source: "desktop", status: "completed", rollbackStatus: "not_started", completedAt: null, conclusion: "success", branchPolicyId: "bp", pullRequestUrl: "https://github.com/acme/api/pull/1" };
const report = buildChangeReport({
  organizationId: "o", from: at("01"), to: at("30"), generatedAt: at("30"), truncated: false, blockingChecks: [],
  executions: [
    { ...base, id: "before_on", commit: D, createdAt: at("01") },          // before the guard decided anything here
    { ...base, id: "checked", commit: A, createdAt: at("03") },
    { ...base, id: "fixed", commit: B, createdAt: at("04") },
    { ...base, id: "unchecked", commit: C, createdAt: at("05") },
    { ...base, id: "rolled_back", commit: A, createdAt: at("06") },        // a rollback is never guarded
    { ...base, id: "staging", commit: C, environment: "Staging", environmentId: "env_s", tier: "staging", createdAt: at("05") },
  ],
  bypasses: [], checkResults: [],
});
const d = (id: string, outcome: GuardDecisionRow["outcome"], commit: string, day: string, extra: Partial<GuardDecisionRow> = {}): GuardDecisionRow =>
  ({ id, date: at(day, "09:59:59").toISOString(), environment: "Production", repository: "acme/api", commit, outcome, reason: null, refusal: null, by: "dev@acme.test", ...extra });
const decisions = [
  d("g_held", "held", A, "02", { refusal: "guard_rules_broken" }),
  d("g_ok", "passed", A, "03"),
  d("g_fix", "fix_forward", B, "04", { reason: "Hotfix for the failing checkout health check" }),
];
const build = (guardDecisions: GuardDecisionRow[] = decisions) => buildRegulatorPack({ framework: "dora", report, generatedAt: at("30"), approvedExecutionIds: new Set(), governedChanges: [], observedChanges: [], guardDecisions, rollbackExecutionIds: new Set(["rolled_back"]) });

describe("regulator pack — production guard (round 7)", () => {
  it("counts decisions and names production deployments a guarded environment let out unchecked", () => {
    const g = build().productionGuard;
    expect(g).toMatchObject({ checks: 3, passed: 1, fixForward: 1, held: 1, guardedEnvironments: ["Production"] });
    // Not the deployment from before the guard decided anything there, not the rollback, not staging.
    expect(g.unchecked).toEqual(["deployment:unchecked"]);
    expect(g.statement).toMatch(/lower environment first/);
  });

  it("leaves controls unchanged and says nothing when the guard never decided", () => {
    const without = build([]);
    expect(without.productionGuard).toMatchObject({ checks: 0, unchecked: [], guardedEnvironments: [] });
    expect(without.controls).toEqual(build().controls);
    expect(regulatorPackCsv(without)).not.toMatch(/Production guard/);
  });

  it("puts the guard in the digest and the CSV", () => {
    expect(build().digest).not.toBe(build([]).digest);
    const csv = regulatorPackCsv(build());
    expect(csv).toContain("# Production guard: 3 decisions (1 passed, 1 stated fix, 1 held) on Production");
    expect(csv).toContain("# Production deployments with no guard check recorded: deployment:unchecked");
  });

  it("matches the commit regardless of case and only a check made before the deployment", () => {
    const on = d("g_on", "passed", D, "01", { date: at("01", "09:00:00").toISOString() });
    expect(build([on, d("g_late", "passed", C, "06")]).productionGuard.unchecked).toContain("deployment:unchecked");
    expect(build([on, d("g_c", "passed", C.toUpperCase(), "05"), d("g_a", "passed", A, "03"), d("g_b", "passed", B, "04")]).productionGuard.unchecked).toEqual([]);
  });

  it("reads only guard audit rows with a valid commit and repository", () => {
    const row = (kind: string, detail: unknown) => regulatorGuardDecision({ id: "x", kind, at: at("02").toISOString(), detail, environment: "Production", by: null });
    expect(row("guard.release_checked", { commitSha: A.toUpperCase(), repositoryFullName: "acme/api", decision: "clear" })).toMatchObject({ outcome: "passed", commit: A, by: "" });
    expect(row("guard.release_checked", { commitSha: A, repositoryFullName: "acme/api", decision: "fix_forward", reason: "r".repeat(900) })!.reason).toHaveLength(500);
    expect(row("release.gate_refused", { commitSha: A, repositoryFullName: "acme/api", reason: "guard_unavailable" })).toMatchObject({ outcome: "held", refusal: "guard_unavailable" });
    expect(row("release.gate_refused", { commitSha: A, repositoryFullName: "acme/api", reason: "freeze_active" })).toBeNull();
    expect(row("guard.release_checked", { commitSha: "not-a-sha", repositoryFullName: "acme/api" })).toBeNull();
    expect(row("guard.release_checked", { commitSha: A })).toBeNull();
    expect(row("guard.release_checked", null)).toBeNull();
  });
});
