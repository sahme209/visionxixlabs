import { describe, expect, it } from "vitest";
import {
  blankStep, changeImpact, diffProcess, environmentsToApprove, evaluateExpression, hasErrors, parseExpression, planForEnvironment, readDefinition,
  renameStep, scopeSentence, slugFromName, stagesOf, validateProcess, type EnvironmentFacts, type ProcessDefinition, type ProcessStep,
} from "../processKernel";

const dev: EnvironmentFacts = { id: "e1", slug: "dev", name: "Dev", tier: "dev", tags: [] };
const stg: EnvironmentFacts = { id: "e2", slug: "staging", name: "Staging", tier: "stage", tags: ["region:us"] };
const prod: EnvironmentFacts = { id: "e3", slug: "prod", name: "Production", tier: "prod", tags: ["region:us"] };
const ENVS = [dev, stg, prod];

let n = 0;
function step(kind: ProcessStep["kind"], name: string, extra: Partial<ProcessStep> = {}): ProcessStep {
  n++;
  const s = blankStep(kind, `stp_test${String(n).padStart(4, "0")}`, slugFromName(name, new Set()), name);
  if (kind === "script") s.script = { shell: "bash", body: "echo hi" };
  if (kind === "manual_intervention") s.manual = { instructions: "Look at staging", responsibleGroupId: null, allowDeployer: false };
  return { ...s, ...extra };
}

function process(...steps: ProcessStep[]): ProcessDefinition { return { steps }; }

describe("validateProcess", () => {
  it("accepts a sound process", () => {
    const def = process(step("script", "Migrate", { outputs: ["VERSION"], required: true }), step("script", "Deploy", { script: { shell: "bash", body: "echo #{steps.migrate.outputs.VERSION}" } }));
    expect(validateProcess(def, ENVS)).toEqual([]);
    expect(validateProcess({ steps: [{ ...def.steps[0]!, required: false }, def.steps[1]!] }, ENVS).map((i) => i.code)).toEqual(["output_maybe_skipped"]);
  });

  it("refuses an output read from a later or parallel step", () => {
    const later = process(step("script", "Deploy", { script: { shell: "bash", body: "echo #{steps.migrate.outputs.VERSION}" } }), step("script", "Migrate", { outputs: ["VERSION"] }));
    expect(validateProcess(later).map((i) => i.code)).toContain("output_later");
    const parallel = process(step("script", "Migrate", { outputs: ["VERSION"] }), step("script", "Deploy", { startTrigger: "with_previous", script: { shell: "bash", body: "echo #{steps.migrate.outputs.VERSION}" } }));
    expect(validateProcess(parallel).map((i) => i.code)).toContain("output_parallel");
  });

  it("refuses an undeclared output and a missing step", () => {
    const def = process(step("script", "Migrate"), step("script", "Deploy", { script: { shell: "bash", body: "#{steps.migrate.outputs.VERSION} #{steps.nope.outputs.X}" } }));
    const codes = validateProcess(def).map((i) => i.code);
    expect(codes).toContain("output_undeclared");
    expect(codes).toContain("output_step_missing");
  });

  it("warns when the producer doesn't run where the reader does", () => {
    const def = process(
      step("script", "Migrate", { outputs: ["VERSION"], required: true, scope: { mode: "only", selectors: ["tier:prod"] } }),
      step("script", "Deploy", { script: { shell: "bash", body: "#{steps.migrate.outputs.VERSION}" } }),
    );
    const w = validateProcess(def, ENVS).find((i) => i.code === "output_maybe_missing");
    expect(w?.message).toContain("dev, staging");
    expect(hasErrors(validateProcess(def, ENVS))).toBe(false);
  });

  it("reads Octopus' output syntax and suggests V19's", () => {
    const def = process(step("script", "Migrate DB", { outputs: ["VERSION"], required: true }), step("script", "Deploy", { script: { shell: "bash", body: "#{Octopus.Action[Migrate DB].Output.VERSION}" } }));
    const issues = validateProcess(def, ENVS);
    expect(hasErrors(issues)).toBe(false);
    expect(issues.find((i) => i.code === "octopus_syntax")?.message).toContain("#{steps.migrate-db.outputs.VERSION}");
  });

  it("checks outputs named in conditions", () => {
    const def = process(step("script", "Check"), step("script", "Deploy", { runWhen: "expression", expression: 'steps.check.outputs.OK == "yes"' }));
    expect(validateProcess(def).map((i) => i.code)).toContain("output_undeclared");
  });

  it("refuses structural mistakes", () => {
    const def = process(
      step("manual_intervention", "Approve", { startTrigger: "with_previous" }),
      step("script", "Approve"),
      step("script", "Required ignore", { required: true, onFailure: "continue" }),
      step("script", "Roll", { windowSize: 2 }),
    );
    const codes = validateProcess(def).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["first_parallel", "manual_parallel", "name_duplicate", "slug_duplicate", "required_continue", "window_without_roles"]));
  });

  it("refuses a bad selector and an empty scope", () => {
    const def = process(step("script", "A", { scope: { mode: "only", selectors: ["prod"] } }), step("script", "B", { scope: { mode: "skip", selectors: [] } }));
    expect(validateProcess(def).map((i) => i.code)).toEqual(expect.arrayContaining(["selector_invalid", "scope_empty"]));
  });

  it("refuses non-https health checks but allows references in the address", () => {
    const bad = process(step("health_check", "Ping", { healthCheck: { url: "http://x.test", expectStatus: 200, attempts: 3, intervalSeconds: 5 } }));
    expect(validateProcess(bad).map((i) => i.code)).toContain("check_url");
    const ok = process(step("health_check", "Ping", { healthCheck: { url: "https://#{vars.HOST}/health", expectStatus: 200, attempts: 3, intervalSeconds: 5 } }));
    expect(hasErrors(validateProcess(ok))).toBe(false);
  });
});

describe("expressions", () => {
  it("parses and evaluates without running code", () => {
    expect(evaluateExpression('vars.Region == "eu" && !deployment.failed', { "vars.Region": "eu", "deployment.failed": "false" })).toEqual({ ok: true, value: true, unresolved: [] });
    expect(evaluateExpression("(environment.tier == 'prod') || vars.Force", { "environment.tier": "dev" })).toEqual({ ok: true, value: false, unresolved: ["vars.Force"] });
    expect(parseExpression("process.exit()").ok).toBe(false);
    expect(parseExpression('vars.A == "x" ==').ok).toBe(false);
  });
});

describe("planForEnvironment", () => {
  const def = process(
    step("script", "Build"),
    step("script", "Web", { roles: ["web"], windowSize: 2 }),
    step("script", "Worker", { startTrigger: "with_previous", roles: ["worker"] }),
    step("manual_intervention", "Check prod", { scope: { mode: "only", selectors: ["tier:prod"] } }),
    step("script", "Notify", { required: false }),
  );
  const targets = [{ id: "t1", name: "web-1", roles: ["web"] }, { id: "t2", name: "web-2", roles: ["web"] }, { id: "t3", name: "web-3", roles: ["web"] }];

  it("groups parallel steps and rolls in windows", () => {
    const plan = planForEnvironment(def, prod, { targets });
    expect(plan.stages.map((s) => s.map((p) => p.slug))).toEqual([["build"], ["web", "worker"], ["check-prod"], ["notify"]]);
    expect(plan.stages[1]![0]!.batches.map((b) => b.map((t) => t.name))).toEqual([["web-1", "web-2"], ["web-3"]]);
    expect(plan.stages[1]![1]!.noTargets).toBe(true);
    expect(plan.manualCount).toBe(1);
  });

  it("skips by environment and by choice, never a required step", () => {
    const plan = planForEnvironment(def, dev, { skip: ["notify", "build"] });
    expect(plan.skipped.map((s) => [s.slug, s.reason])).toEqual([["build", "chosen"], ["check-prod", "environment"], ["notify", "chosen"]]);
    expect(plan.refusedSkips).toEqual([]);
    const req = planForEnvironment({ steps: def.steps.map((s) => s.slug === "build" ? { ...s, required: true } : s) }, dev, { skip: ["build"] });
    expect(req.refusedSkips).toEqual(["build"]);
  });

  it("keeps parallel siblings together when their stage's first step is skipped", () => {
    const d = process(step("script", "A"), step("script", "B", { scope: { mode: "skip", selectors: ["env:dev"] } }), step("script", "C", { startTrigger: "with_previous" }));
    expect(planForEnvironment(d, dev).stages.map((s) => s.map((p) => p.slug))).toEqual([["a"], ["c"]]);
  });
});

describe("renames, diff and impact", () => {
  it("renames a step and its references", () => {
    const def = process(step("script", "Migrate", { outputs: ["V"] }), step("script", "Deploy", { script: { shell: "bash", body: "echo #{steps.migrate.outputs.V}" }, runWhen: "expression", expression: 'steps.migrate.outputs.V != ""', env: { X: "#{steps.migrate.outputs.V}" } }));
    const out = renameStep(def, "migrate", "db-migrate");
    expect(out.steps[0]!.slug).toBe("db-migrate");
    expect(out.steps[1]!.script!.body).toBe("echo #{steps.db-migrate.outputs.V}");
    expect(out.steps[1]!.expression).toBe('steps.db-migrate.outputs.V != ""');
    expect(out.steps[1]!.env!.X).toBe("#{steps.db-migrate.outputs.V}");
    expect(hasErrors(validateProcess(out))).toBe(false);
  });

  it("diffs by stable id", () => {
    const a = step("script", "A"), b = step("script", "B"), c = step("script", "C");
    const diff = diffProcess(process(a, b), process(b, { ...a, name: "A2" }, c));
    expect(diff).toEqual([
      { slug: "b", name: "B", change: "moved", fields: [] },
      { slug: "a", name: "A2", change: "changed", fields: ["name"] },
      { slug: "c", name: "C", change: "added", fields: [] },
    ]);
    expect(diffProcess(process(a, b), process(b, a))).toEqual([{ slug: "b", name: "B", change: "moved", fields: [] }, { slug: "a", name: "A", change: "moved", fields: [] }]);
  });

  it("finds which environments change and what gets less safe in production", () => {
    const gate = step("manual_intervention", "Gate", { scope: { mode: "only", selectors: ["tier:prod"] } });
    const run = step("script", "Run", { required: true });
    const before = process(run, gate);
    const after = process({ ...run, required: false, script: { shell: "bash", body: "echo changed" } });
    const impact = changeImpact(before, after, ENVS);
    expect(impact.map((i) => [i.environment.slug, i.changed])).toEqual([["dev", true], ["staging", true], ["prod", true]]);
    const p = impact.find((i) => i.environment.slug === "prod")!;
    expect(p.concerns).toEqual(expect.arrayContaining(["1 manual intervention no longer runs here", "Run is no longer required, so a deploy can skip it", "The script of Run changes"]));
    expect(environmentsToApprove(impact).map((i) => i.environment.slug)).toEqual(["prod"]);
    // A change scoped away from production needs no production approval.
    const devOnly = process(run, gate, step("script", "Dev seed", { scope: { mode: "only", selectors: ["env:dev"] } }));
    expect(environmentsToApprove(changeImpact(before, devOnly, ENVS))).toEqual([]);
  });
});

describe("helpers", () => {
  it("stages, slugs, scope words and stored JSON", () => {
    expect(stagesOf([{ startTrigger: "after_previous" }, { startTrigger: "with_previous" }, { startTrigger: "after_previous" }] as const).map((s) => s.length)).toEqual([2, 1]);
    expect(slugFromName("Deploy Web!", new Set(["deploy-web"]))).toBe("deploy-web-2");
    expect(scopeSentence({ mode: "skip", selectors: ["env:dev", "tier:prod", "region:eu"] })).toBe("Every environment except dev, prod tier, region:eu");
    expect(readDefinition({ steps: [null, { id: "x" }] }).steps).toHaveLength(1);
    expect(readDefinition("nope").steps).toEqual([]);
  });
});
