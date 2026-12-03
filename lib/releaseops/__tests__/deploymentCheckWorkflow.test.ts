import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { generateCheckWorkflow, type GeneratableCheck } from "../deploymentCheckWorkflow";
import { validateCheck } from "../deploymentChecks";

const c = (over: Partial<GeneratableCheck>): GeneratableCheck => ({ key: "health-probe", name: "Health probe", kind: "smoke_test", stage: "verify", mode: "blocking", enabled: true, version: 3, spec: { url: "https://app.example.invalid/health", expectStatus: 200, maxLatencyMs: 500 }, ...over });

describe("generateCheckWorkflow", () => {
  it("produces valid YAML with one job per CI-runnable check and explains skipped ones", () => {
    const out = generateCheckWorkflow([
      c({}),
      c({ key: "smoke-script", name: "Script", kind: "custom_script", mode: "advisory", spec: { scriptPath: "scripts/smoke.sh", runner: "github_actions" } }),
      c({ key: "runbook", name: "Manual", kind: "manual_checklist", spec: { items: ["x"] } }),
      c({ key: "errors", name: "Errors", kind: "health_check", spec: { metric: "m", comparison: "below", threshold: 1, windowMinutes: 5 } }),
      c({ key: "off", enabled: false }),
    ]);
    const doc = parseDocument(out.yaml); expect(doc.errors).toEqual([]);
    const js = doc.toJS() as { jobs: Record<string, { env: Record<string, string>; "continue-on-error"?: boolean }>; permissions: unknown };
    expect(Object.keys(js.jobs).sort()).toEqual(["check_health_probe", "check_smoke_script"]);
    expect(js.jobs.check_health_probe.env).toMatchObject({ V19_CHECK_KEY: "health-probe", V19_CHECK_VERSION: "3", CHECK_URL: "https://app.example.invalid/health" });
    expect(js.jobs.check_smoke_script["continue-on-error"]).toBe(true);
    expect(js.permissions).toEqual({ contents: "read" });
    expect(out.skipped.map((s) => s.key).sort()).toEqual(["errors", "off", "runbook"]);
    expect(out.yaml).toContain("if: inputs.stage == 'verify' || inputs.stage == 'all'");
    expect(out.yaml).not.toMatch(/inputs\.stage == "/);
  });
  it("keeps spec values out of shell text, so validated values cannot inject commands", () => {
    const weird = c({ name: 'Probe "quoted" $(id)', spec: { url: "https://app.example.invalid/h?q=$(id)&x=`id`", expectStatus: 200, maxLatencyMs: 500 } });
    expect(validateCheck({ key: weird.key, name: weird.name, kind: weird.kind, stage: weird.stage, mode: weird.mode, spec: weird.spec }).ok).toBe(true);
    const out = generateCheckWorkflow([weird]);
    const js = parseDocument(out.yaml).toJS() as { jobs: Record<string, { name: string; env: Record<string, string>; steps: Array<{ run?: string }> }> };
    expect(js.jobs.check_health_probe.env.CHECK_URL).toBe("https://app.example.invalid/h?q=$(id)&x=`id`");
    expect(js.jobs.check_health_probe.steps.map((s) => s.run ?? "").join("\n")).not.toContain("$(id)");
  });
  it("refuses CI expressions in any check text", () => {
    expect(validateCheck({ key: "x", name: "Leak ${{ secrets.TOKEN }}", kind: "smoke_test", stage: "verify", mode: "blocking", spec: { url: "https://a.example.invalid/", expectStatus: 200, maxLatencyMs: 5 } }).ok).toBe(false);
    expect(validateCheck({ key: "x", name: "ok", kind: "manual_checklist", stage: "verify", mode: "blocking", spec: { items: ["fine", "${{ github.token }}"] } }).ok).toBe(false);
  });
  it("reports each job's result to V19 only when the secret exists, as idempotent evidence", () => {
    const out = generateCheckWorkflow([c({})]);
    const js = parseDocument(out.yaml).toJS() as { jobs: Record<string, { steps: Array<{ name: string; if?: string; env?: Record<string, string>; run?: string }> }> };
    const steps = js.jobs.check_health_probe.steps;
    expect(steps[0].name).toBe("Start timer");
    const report = steps[steps.length - 1];
    expect(report.name).toBe("Report result to V19");
    expect(report.if).toBe("always() && env.V19_API_KEY != ''");
    expect(report.env?.V19_API_KEY).toBeUndefined();
    expect((js.jobs.check_health_probe as unknown as { env: Record<string, string> }).env.V19_API_KEY).toBe("${{ secrets.V19_API_KEY }}");
    expect(report.run).toContain("/api/v1/checks/results");
    expect(report.run).toContain('--arg idem "$RUN_KEY-$V19_CHECK_KEY"');
  });
  it("estimates cost with the pinned Infracost action and reports the monthly cost to V19", () => {
    const out = generateCheckWorkflow([c({ key: "infra-cost", name: "Cost", kind: "cost_estimate", stage: "validate", spec: { tool: "infracost", path: "infra/prod", maxMonthlyIncreaseUsd: 500 } }), c({})]);
    expect(parseDocument(out.yaml).errors).toEqual([]);
    const js = parseDocument(out.yaml).toJS() as { jobs: Record<string, { env: Record<string, string>; steps: Array<{ uses?: string; with?: Record<string, string>; run?: string }> }> };
    const job = js.jobs.check_infra_cost;
    expect(job.env.COST_PATH).toBe("infra/prod");
    expect(job.steps.some((st) => st.uses === "infracost/actions/setup@a5783eb98adc93aa7a0049fce0abb06fdd30770a" && st.with?.["api-key"] === "${{ secrets.INFRACOST_API_KEY }}")).toBe(true);
    const report = job.steps.find((st) => st.run?.includes("/api/v1/checks/results"))!.run!;
    expect(report).toContain("monthlyCostUsd");
    expect(js.jobs.check_health_probe.steps.find((st) => st.run?.includes("/api/v1/checks/results"))!.run).not.toContain("monthlyCostUsd");
  });
  it("migration safety: collects only the added SQL files and sends them with the result", () => {
    const check = { key: "migrations", name: "Migration safety", kind: "migration_safety", stage: "validate", mode: "blocking", enabled: true, version: 1, spec: { path: "prisma/migrations", dialect: "postgresql", blockLocking: false } } as unknown as GeneratableCheck;
    const out = generateCheckWorkflow([check]);
    expect(out.included).toEqual(["migrations"]);
    const doc = parseDocument(out.yaml);
    expect(doc.errors).toEqual([]);
    const steps = (doc.toJS() as { jobs: Record<string, { steps: Array<{ name?: string; run?: string }> }> }).jobs;
    const run = Object.values(steps)[0].steps.map((x) => x.run ?? "").join("\n");
    expect(run).toContain('git diff --name-only --diff-filter=A "$base"...HEAD -- "$MIGRATIONS_PATH"');
    expect(run).toContain("--slurpfile migrations");
    expect(run).toContain("migrationFiles:$migrations[0]");
    expect(run).toContain('test -f "$RUNNER_TEMP/migrations.json" || echo null');
  });
  it("passes only named repository secrets to a marketplace action as environment variables", () => {
    const snyk = c({ key: "snyk-deps", name: "Snyk", kind: "marketplace_action", stage: "validate", spec: { action: "snyk/actions/node", commit: "9adf32b1121593767fc3c057af55b55db032dc04", inputs: ["command=test"], secrets: ["SNYK_TOKEN"] } });
    expect(validateCheck({ key: snyk.key, name: snyk.name, kind: snyk.kind, stage: snyk.stage, mode: snyk.mode, spec: snyk.spec }).ok).toBe(true);
    expect(validateCheck({ ...snyk, spec: { ...snyk.spec, secrets: ["GITHUB_TOKEN"] } }).ok).toBe(false);
    expect(validateCheck({ ...snyk, spec: { ...snyk.spec, secrets: ["token value"] } }).ok).toBe(false);
    const out = generateCheckWorkflow([snyk]);
    const doc = parseDocument(out.yaml); expect(doc.errors).toEqual([]);
    const steps = (doc.toJS() as { jobs: Record<string, { steps: Array<{ uses?: string; env?: Record<string, string> }> }> }).jobs.check_snyk_deps.steps;
    expect(steps.find((s) => s.uses?.startsWith("snyk/actions/node@"))?.env).toEqual({ SNYK_TOKEN: "${{ secrets.SNYK_TOKEN }}" });
  });
});
