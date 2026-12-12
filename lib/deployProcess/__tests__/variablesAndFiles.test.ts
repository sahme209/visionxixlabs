import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { blankStep, changeImpact, environmentsToApprove, readDefinition, renameStep, slugFromName, validateProcess, type EnvironmentFacts, type ProcessDefinition, type ProcessStep } from "../processKernel";
import { compileForEnvironment, secretEnvName } from "../processCompile";
import { diffProcessVariables, resolveProcessVariables, validateProcessVariables, type ProcessVariable } from "../processVariables";
import { substitutionSentence, validateSubstitution, type FileSubstitution } from "../fileSubstitution";

const dev: EnvironmentFacts = { id: "e1", slug: "dev", name: "Dev", tier: "dev", tags: ["region:us"] };
const prod: EnvironmentFacts = { id: "e3", slug: "prod", name: "Production", tier: "prod", tags: ["region:eu"] };

let n = 0;
function step(kind: ProcessStep["kind"], name: string, extra: Partial<ProcessStep> = {}): ProcessStep {
  n++;
  const s = blankStep(kind, `stp_var${String(n).padStart(4, "0")}`, slugFromName(name, new Set()), name);
  if (kind === "script") s.script = { shell: "bash", body: "echo hi" };
  return { ...s, ...extra };
}
const v = (name: string, value: string, selectors: string[] = [], steps: string[] = []): ProcessVariable => ({ name, value, scope: { selectors, steps } });

describe("process variables", () => {
  it("picks the most specific value: step beats env, env beats tier beats tag beats none", () => {
    const vars = [v("HOST", "any"), v("HOST", "eu", ["region:eu"]), v("HOST", "prodtier", ["tier:prod"]), v("HOST", "prod", ["env:prod"]), v("HOST", "migrate", [], ["migrate"])];
    expect(resolveProcessVariables(vars, prod, null).resolved[0]!.value).toBe("prod");
    expect(resolveProcessVariables(vars, prod, "migrate").resolved[0]!.value).toBe("migrate");
    expect(resolveProcessVariables(vars, dev, null).resolved[0]!.value).toBe("any");
    expect(resolveProcessVariables(vars.slice(0, 2), prod, null).resolved[0]!.value).toBe("eu");
  });

  it("names a tie with different values instead of picking one", () => {
    const r = resolveProcessVariables([v("HOST", "a", ["region:eu"]), v("HOST", "b", ["tier:x", "owner:z"].slice(1))], { slug: "p", tier: "prod", tags: ["region:eu", "owner:z"] }, null);
    expect(r.resolved).toEqual([]);
    expect(r.conflicts[0]!.message).toMatch(/HOST has 2 values that apply equally/);
  });

  it("validates names, reserved names, scopes, unknown steps and duplicates", () => {
    const codes = validateProcessVariables([v("lower", "x"), v("V19_ENVIRONMENT", "x"), v("A", "x", ["bad"]), v("B", "x", [], ["nope"]), v("C", "1"), v("C", "2")], new Set(["deploy"])).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["variable_name", "variable_reserved", "variable_selector", "variable_step_unknown", "variable_duplicate"]));
  });

  it("lists changes by name only", () => {
    expect(diffProcessVariables([v("A", "1"), v("B", "1")], [v("A", "2"), v("C", "1")])).toEqual([{ name: "A", change: "changed" }, { name: "B", change: "removed" }, { name: "C", change: "added" }]);
  });

  it("a variable change that reaches production needs production's approval; one scoped elsewhere doesn't", () => {
    const steps = [step("script", "Deploy")];
    const before: ProcessDefinition = { steps, variables: [v("HOST", "old")] };
    const impact = changeImpact(before, { steps, variables: [v("HOST", "new")] }, [dev, prod]);
    expect(environmentsToApprove(impact).map((i) => i.environment.slug)).toEqual(["prod"]);
    expect(impact.find((i) => i.environment.slug === "prod")!.concerns).toContain("Variable HOST is changed here");
    const devOnly = changeImpact(before, { steps, variables: [v("HOST", "old"), v("DEBUG", "1", ["env:dev"])] }, [dev, prod]);
    expect(environmentsToApprove(devOnly)).toEqual([]);
  });

  it("readDefinition keeps variables and renameStep moves step scopes", () => {
    const def = readDefinition({ steps: [step("script", "Migrate")], variables: [v("A", "1", [], ["migrate"])] });
    expect(def.variables).toHaveLength(1);
    expect(renameStep(def, "migrate", "db-migrate").variables![0]!.scope.steps).toEqual(["db-migrate"]);
  });

  it("validateProcess reports variable errors", () => {
    expect(validateProcess({ steps: [step("script", "X")], variables: [v("bad name", "1")] }).some((i) => i.code === "variable_name")).toBe(true);
  });
});

describe("compiling variables", () => {
  it("exports the step's process variables, which win, and checks #{vars.X} against what's known", () => {
    const s = step("script", "Deploy", { script: { shell: "bash", body: 'echo "#{vars.HOST} #{vars.REGION}"' } });
    const def: ProcessDefinition = { steps: [s], variables: [v("HOST", "db.prod", ["env:prod"])] };
    const ok = compileForEnvironment(def, prod, { releaseVersion: "1.0.0", knownVariables: ["REGION"] });
    expect(ok.ok).toBe(true);
    expect(ok.segments[0]!.pipeline.steps[0]!.run).toContain('export HOST="db.prod"');
    const missing = compileForEnvironment(def, dev, { releaseVersion: "1.0.0", knownVariables: ["REGION"] });
    expect(missing.problems.map((p) => p.code)).toEqual(["variable_missing"]);
    // Not known isn't "missing": nothing is claimed.
    expect(compileForEnvironment(def, dev, { releaseVersion: "1.0.0" }).problems).toEqual([]);
  });

  it("a conflict stops the plan", () => {
    const s = step("script", "Deploy");
    const r = compileForEnvironment({ steps: [s], variables: [v("A", "1", ["region:eu"]), v("A", "2", ["owner:x"])] }, { ...prod, tags: ["region:eu", "owner:x"] }, { releaseVersion: "1", knownVariables: [] });
    expect(r.problems.map((p) => p.code)).toContain("variable_conflict");
  });
});

describe("file substitution", () => {
  const files = (extra: Partial<FileSubstitution> = {}): FileSubstitution => ({ paths: ["config/app.json"], format: "json", strict: true, secrets: [], ...extra });

  it("validates paths and formats", () => {
    expect(validateSubstitution(files())).toEqual([]);
    expect(validateSubstitution(files({ paths: ["../etc/passwd"] }))[0]).toMatch(/inside the repository/);
    expect(validateSubstitution(files({ paths: ["/abs.json"] }))[0]).toMatch(/inside the repository/);
    expect(validateSubstitution(files({ paths: ["a.yaml"] }))[0]).toMatch(/isn't a .json file/);
    expect(validateSubstitution(files({ format: "xml" as never })).length).toBe(1);
    expect(substitutionSentence(files())).toMatch(/JSON settings/);
  });

  function runCompiled(def: ProcessDefinition, env: EnvironmentFacts, known: string[], repo: Record<string, string>, extraEnv: Record<string, string> = {}) {
    const r = compileForEnvironment(def, env, { releaseVersion: "1.0.0", knownVariables: known });
    expect(r.problems).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), "v19-sub-"));
    for (const [p, c] of Object.entries(repo)) { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), c); }
    const results: Array<{ ok: boolean; out: string }> = [];
    for (const st of r.segments[0]!.pipeline.steps) {
      try { results.push({ ok: true, out: execFileSync("bash", ["-c", st.run], { cwd: dir, env: { PATH: process.env.PATH!, HOME: dir, ...extraEnv } as unknown as NodeJS.ProcessEnv, encoding: "utf8" }) }); }
      catch (e) { results.push({ ok: false, out: String((e as { stdout?: string }).stdout ?? "") }); }
    }
    return { dir, results, compiled: r };
  }

  it("fills JSON leaves named like variables and keeps types; never prints values", () => {
    const s = step("substitute_files", "Fill config", { files: files({ strict: false }) });
    const { dir, results } = runCompiled({ steps: [s], variables: [v("DB__HOST", "db.prod", ["env:prod"]), v("DB__PORT", "6543")] }, prod, ["FEATURES__BETA"], {
      "config/app.json": JSON.stringify({ Db: { Host: "localhost", Port: 5432 }, Features: { Beta: false }, Other: "x" }),
    }, { FEATURES__BETA: "true", PATH_SECRET_SHOULD_NOT_LEAK: "no" });
    expect(results.at(-1)!.ok).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "config/app.json"), "utf8"))).toEqual({ Db: { Host: "db.prod", Port: 6543 }, Features: { Beta: true }, Other: "x" });
    expect(results.at(-1)!.out).toContain("3 values filled");
    expect(results.at(-1)!.out).not.toContain("db.prod");
  });

  it("fills #{tokens} and secrets in any file, and strict mode fails on what's left, naming it", () => {
    const s = step("substitute_files", "Fill", { files: { paths: ["deploy/**/*.yaml"], format: "tokens", strict: true, secrets: ["db-password"] } });
    const def: ProcessDefinition = { steps: [s], variables: [v("HOST", "db.prod")] };
    const good = runCompiled(def, prod, [], { "deploy/a/b/values.yaml": "host: #{HOST}\npw: #{secret.db-password}\n" }, { [secretEnvName("db-password")]: "hunter2" });
    const filled = readFileSync(join(good.dir, "deploy/a/b/values.yaml"), "utf8");
    expect(good.results.at(-1)!.ok).toBe(true);
    expect(filled).toBe("host: db.prod\npw: hunter2\n");
    expect(good.compiled.segments[0]!.pipeline.secrets).toEqual(["db-password"]);
    const bad = runCompiled(def, prod, [], { "deploy/x.yaml": "host: #{HOST}\nport: #{PORT}\n" });
    expect(bad.results.at(-1)!.ok).toBe(false);
    expect(bad.results.at(-1)!.out).toContain("left unfilled: deploy/x.yaml: PORT");
  });

  it("only fills names the step may see: never PATH or the runner's own environment", () => {
    const s = step("substitute_files", "Fill", { files: { paths: [".env"], format: "dotenv", strict: false, secrets: [] } });
    const { dir } = runCompiled({ steps: [s], variables: [v("APP_MODE", "prod mode")] }, prod, [], { ".env": "APP_MODE=dev\nPATH=/keep\nHOME=/keep\n" });
    expect(readFileSync(join(dir, ".env"), "utf8")).toBe('APP_MODE="prod mode"\nPATH=/keep\nHOME=/keep\n');
  });

  it("can't compile a substitution when the environment's variables couldn't be read", () => {
    const s = step("substitute_files", "Fill", { files: files() });
    expect(compileForEnvironment({ steps: [s] }, prod, { releaseVersion: "1" }).problems.map((p) => p.code)).toEqual(["variables_not_known"]);
  });

  it("a health check compiles to a program the shell runs as written", () => {
    const s = step("health_check", "Check", { healthCheck: { url: "https://example.invalid/health", expectStatus: 200, attempts: 1, intervalSeconds: 1 } });
    const r = compileForEnvironment({ steps: [s] }, prod, { releaseVersion: "1", knownVariables: [] });
    execFileSync("bash", ["-n", "-c", r.segments[0]!.pipeline.steps[0]!.run]);
    expect(r.segments[0]!.pipeline.steps[0]!.run).toContain("<<'V19_PROGRAM_END'");
  });
});
