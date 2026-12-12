import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { blankStep, slugFromName, type EnvironmentFacts, type ProcessStep } from "../processKernel";
import { compileForEnvironment, compiledSentence, dq, secretEnvName } from "../processCompile";
import { lifecycleProgress, mayDeploy, nextStep, readLifecycle, validateLifecycle, type EnvironmentProof, type LifecycleDefinition } from "../lifecycleKernel";
import { advanceRun, mayAnswerPause, partAfterPause, runSentence, snapshotCanonical, suggestVersion, variableDrift, versionRefusal, type RunPart } from "../releaseKernel";

const dev: EnvironmentFacts = { id: "e1", slug: "dev", name: "Dev", tier: "dev", tags: [] };
const stg: EnvironmentFacts = { id: "e2", slug: "staging", name: "Staging", tier: "stage", tags: [] };
const prod: EnvironmentFacts = { id: "e3", slug: "prod", name: "Production", tier: "prod", tags: [] };

let n = 0;
function step(kind: ProcessStep["kind"], name: string, extra: Partial<ProcessStep> = {}): ProcessStep {
  n++;
  const s = blankStep(kind, `stp_rel${String(n).padStart(4, "0")}`, slugFromName(name, new Set()), name);
  if (kind === "script") s.script = { shell: "bash", body: "echo hi" };
  if (kind === "manual_intervention") s.manual = { instructions: "Check staging", responsibleGroupId: null, allowDeployer: false };
  return { ...s, ...extra };
}
/** A clean environment like the runner's: PATH, HOME and the step text only. */
const shellEnv = (home: string, run: string) => ({ PATH: process.env.PATH ?? "", HOME: home, STEP_RUN: run }) as unknown as NodeJS.ProcessEnv;
const script = (name: string, body: string, extra: Partial<ProcessStep> = {}) => step("script", name, { script: { shell: "bash", body }, ...extra });

describe("compileForEnvironment", () => {
  it("compiles a plain process into one runner job", () => {
    const c = compileForEnvironment({ steps: [script("Build", "echo build"), script("Ship", "echo ship")] }, dev, { releaseVersion: "1.0.0" });
    expect(c.ok).toBe(true);
    expect(c.segments).toHaveLength(1);
    expect(c.segments[0]!.pipeline.steps.map((s) => s.name)).toEqual(["Build", "Ship"]);
    expect(c.segments[0]!.pauseAfter).toBeNull();
    expect(compiledSentence(c)).toBe("2 steps on the V19 Runner.");
  });

  it("splits at a manual intervention and carries who may answer", () => {
    const c = compileForEnvironment({ steps: [script("Migrate", "echo m"), step("manual_intervention", "Check it"), script("Ship", "echo s")] }, prod, { releaseVersion: "1.0.0" });
    expect(c.ok).toBe(true);
    expect(c.segments.map((s) => s.stepSlugs)).toEqual([["migrate"], ["ship"]]);
    expect(c.segments[0]!.pauseAfter).toMatchObject({ slug: "check-it", instructions: "Check staging", allowDeployer: false });
    expect(compiledSentence(c)).toContain("1 pause");
  });

  it("rewrites variables, secrets and V19 values into the runner's environment", () => {
    const c = compileForEnvironment({ steps: [script("Ship", "deploy #{vars.API_URL} #{secrets.db-password} #{v19.environment} #{v19.release} #{v19.environment_tier}")] }, prod, { releaseVersion: "2.1.0" });
    expect(c.ok).toBe(true);
    const run = c.segments[0]!.pipeline.steps[0]!.run;
    expect(run).toContain("deploy ${API_URL} ${DB_PASSWORD} ${V19_ENVIRONMENT} 2.1.0 prod");
    expect(c.segments[0]!.pipeline.secrets).toEqual(["db-password"]);
    expect(secretEnvName("1st.key")).toBe("_1ST_KEY");
  });

  it("names everything the runner can't do instead of approximating it", () => {
    const def = { steps: [
      step("script", "Win", { script: { shell: "pwsh", body: "Write-Host hi" } }),
      script("Roles", "echo", { roles: ["web"] }),
      script("Cleanup", "echo", { runWhen: "always" }),
      script("Cond", "echo", { runWhen: "expression", expression: "true" }),
      script("Ask", "echo", { onFailure: "ask" }),
      script("Bad var", "#{vars.lower-case}"),
    ] };
    const codes = compileForEnvironment(def, dev, { releaseVersion: "1" }).problems.map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["pwsh_needs_windows", "roles_need_targets", "runs_after_failure", "condition_not_supported", "ask_on_failure", "variable_name"]));
    expect(compileForEnvironment(def, dev, { releaseVersion: "1" }).ok).toBe(false);
  });

  it("refuses an output read across a pause", () => {
    const def = { steps: [script("Migrate", "echo", { outputs: ["VERSION"], required: true }), step("manual_intervention", "Look"), script("Ship", "echo #{steps.migrate.outputs.VERSION}")] };
    expect(compileForEnvironment(def, dev, { releaseVersion: "1" }).problems.map((p) => p.code)).toContain("output_across_pause");
  });

  it("passes an output from one step to the next for real, in a shell", () => {
    const def = { steps: [
      script("Migrate", "echo 'noise'\necho '##v19[set-output name=VERSION]42'\nprintf '##v19[set-output name=OTHER]x\\r\\n'", { outputs: ["VERSION", "OTHER"], required: true }),
      script("Ship", "echo \"got #{steps.migrate.outputs.VERSION}\""),
    ] };
    const c = compileForEnvironment(def, dev, { releaseVersion: "1" });
    expect(c.ok).toBe(true);
    const home = mkdtempSync(join(tmpdir(), "v19-out-"));
    const runStep = (run: string) => execFileSync("sh", ["-c", 'eval "$STEP_RUN"'], { env: shellEnv(home, run), encoding: "utf8" });
    const [first, second] = c.segments[0]!.pipeline.steps;
    expect(runStep(first!.run)).toContain("noise");
    expect(runStep(second!.run).trim()).toBe("got 42");
  });

  it("keeps a failing producer's exit code, and continue-on-failure goes on", () => {
    const failing = compileForEnvironment({ steps: [script("Migrate", "echo '##v19[set-output name=V]1'; exit 3", { outputs: ["V"], required: true }), script("Ship", "echo #{steps.migrate.outputs.V}")] }, dev, { releaseVersion: "1" });
    const home = mkdtempSync(join(tmpdir(), "v19-out-"));
    let code = 0;
    try { execFileSync("sh", ["-c", 'eval "$STEP_RUN"'], { env: shellEnv(home, failing.segments[0]!.pipeline.steps[0]!.run), stdio: "pipe" }); } catch (e) { code = (e as { status: number }).status; }
    expect(code).toBe(3);
    const cont = compileForEnvironment({ steps: [script("Flaky", "exit 1", { onFailure: "continue" })] }, dev, { releaseVersion: "1" });
    expect(() => execFileSync("sh", ["-c", 'eval "$STEP_RUN"'], { env: shellEnv(home, cont.segments[0]!.pipeline.steps[0]!.run), stdio: "pipe" })).not.toThrow();
  });

  it("escapes values for a double-quoted shell string", () => {
    expect(dq('a"b$c`d\\e')).toBe('a\\"b\\$c\\`d\\\\e');
  });
});

const life = (over: Partial<LifecycleDefinition["phases"][number]>[] = []): LifecycleDefinition => ({ phases: [
  { name: "Dev", environmentIds: ["e1"], minimum: "all", soakMinutes: 0, watchHealthy: false, optional: false, ...over[0] },
  { name: "Staging", environmentIds: ["e2"], minimum: "all", soakMinutes: 60, watchHealthy: true, optional: false, ...over[1] },
  { name: "Production", environmentIds: ["e3"], minimum: "all", soakMinutes: 0, watchHealthy: false, optional: false, ...over[2] },
] });
const NOW = new Date("2026-12-12T12:00:00Z");
const proof = (environmentId: string, p: Partial<EnvironmentProof> = {}): EnvironmentProof => ({ environmentId, succeededAt: null, running: false, failedAfter: false, watch: "not_watched", ...p });
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe("lifecycles", () => {
  it("validates phases", () => {
    const known = new Set(["e1", "e2", "e3"]);
    expect(validateLifecycle(life(), known)).toEqual([]);
    expect(validateLifecycle({ phases: [] }, known).map((i) => i.code)).toEqual(["no_phases"]);
    const bad = life([{ environmentIds: ["e1", "nope"] }, { environmentIds: ["e1"], soakMinutes: 99_999 }, { optional: true }]);
    expect(validateLifecycle(bad, known).map((i) => i.code)).toEqual(expect.arrayContaining(["environment_unknown", "environment_twice", "soak_invalid", "last_optional"]));
    expect(readLifecycle({ phases: [{ name: " A ", environmentIds: ["e1", 3], minimum: "x" }] }).phases[0]).toEqual({ name: "A", environmentIds: ["e1"], minimum: "all", soakMinutes: 0, watchHealthy: false, optional: false });
  });

  it("opens the next phase only on proof: success, soak and a healthy Watch", () => {
    const def = life();
    let p = lifecycleProgress(def, [], NOW);
    expect(p.map((x) => x.state)).toEqual(["open", "locked", "locked"]);
    expect(mayDeploy(p, "e2")).toMatchObject({ ok: false, code: "earlier_phase_not_proven" });

    p = lifecycleProgress(def, [proof("e1", { succeededAt: hoursAgo(2) }), proof("e2", { succeededAt: hoursAgo(0.5), watch: "healthy" })], NOW);
    expect(p[1]!.environments[0]!.state).toBe("soaking");
    expect(mayDeploy(p, "e3").ok).toBe(false);

    p = lifecycleProgress(def, [proof("e1", { succeededAt: hoursAgo(2) }), proof("e2", { succeededAt: hoursAgo(2), watch: "unknown" })], NOW);
    expect(p[1]!.environments[0]!.state).toBe("watch_pending");
    expect(p[1]!.environments[0]!.sentence).toContain("not known right now");
    expect(mayDeploy(p, "e3").ok).toBe(false);

    p = lifecycleProgress(def, [proof("e1", { succeededAt: hoursAgo(2) }), proof("e2", { succeededAt: hoursAgo(2), watch: "healthy" })], NOW);
    expect(p.map((x) => x.state)).toEqual(["done", "done", "open"]);
    expect(mayDeploy(p, "e3")).toEqual({ ok: true });
    expect(nextStep(p)).toBe("Ready to deploy to e3.");
    expect(mayDeploy(p, "e9")).toMatchObject({ ok: false, code: "not_in_lifecycle" });
  });

  it("an optional phase never holds the next one", () => {
    const def = life([{}, { optional: true }]);
    const p = lifecycleProgress(def, [proof("e1", { succeededAt: hoursAgo(1) })], NOW);
    expect(p.map((x) => x.state)).toEqual(["done", "skipped", "open"]);
    expect(mayDeploy(p, "e3").ok).toBe(true);
  });

  it("a failure comes first in the next step", () => {
    const p = lifecycleProgress(life(), [proof("e1", { succeededAt: hoursAgo(1), failedAfter: true })], NOW, (id) => ({ e1: "Dev" })[id] ?? id);
    expect(nextStep(p)).toContain("The last deploy to Dev failed.");
    expect(p[0]!.state).toBe("proving");
  });

  it("minimum one: any environment proves the phase", () => {
    const def: LifecycleDefinition = { phases: [{ name: "Canary", environmentIds: ["e1", "e2"], minimum: "one", soakMinutes: 0, watchHealthy: false, optional: false }, { name: "Production", environmentIds: ["e3"], minimum: "all", soakMinutes: 0, watchHealthy: false, optional: false }] };
    expect(lifecycleProgress(def, [proof("e2", { succeededAt: hoursAgo(1) })], NOW).map((x) => x.state)).toEqual(["done", "open"]);
  });
});

describe("releases", () => {
  it("versions never repeat", () => {
    expect(versionRefusal("1.4.0", new Set())).toBeNull();
    expect(versionRefusal("1.4.0", new Set(["1.4.0"]))).toContain("already exists");
    expect(versionRefusal("bad version", new Set())).toContain("up to 40");
    expect(suggestVersion("1.4.9", "2026.12.12")).toBe("1.4.10");
    expect(suggestVersion(null, "2026.12.12")).toBe("2026.12.12.1");
  });

  it("the snapshot digest text is stable and keeps every variable", () => {
    const base = { processId: "p", processVersion: 2, processDigest: "d", repositoryFullName: "a/b", sourceRef: "v1", commitSha: "c", lifecycleId: "l", lifecycleDigest: "ld" };
    const a = snapshotCanonical({ ...base, variables: { e2: "y", e1: "x" } });
    expect(a).toBe(snapshotCanonical({ ...base, variables: { e1: "x", e2: "y" } }));
    expect(a).toContain('"e1":"x"');
    expect(variableDrift({ e1: "x" }, "e1", "x")).toBe("same");
    expect(variableDrift({ e1: "x" }, "e1", "z")).toBe("changed");
    expect(variableDrift({ e1: "x" }, "e1", null)).toBe("not_known");
    expect(variableDrift({}, "e1", "x")).toBe("not_known");
  });

  const pause = { slug: "look", name: "Look", instructions: "", responsibleGroupId: null, allowDeployer: false };
  const parts: RunPart[] = [{ stepSlugs: ["a"], pauseAfter: pause }, { stepSlugs: ["b"], pauseAfter: null }];

  it("runs pause after a part and succeed after the last", () => {
    expect(advanceRun({ status: "running", part: 0, parts, execution: { status: "completed", conclusion: "success" } })).toEqual({ kind: "pause", part: 0 });
    expect(advanceRun({ status: "running", part: 1, parts, execution: { status: "completed", conclusion: "success" } })).toEqual({ kind: "succeed" });
    expect(advanceRun({ status: "running", part: 0, parts, execution: { status: "completed", conclusion: "failure" } })).toEqual({ kind: "fail", reason: "part_failed" });
    expect(advanceRun({ status: "running", part: 0, parts, execution: { status: "running", conclusion: null } })).toEqual({ kind: "none" });
    expect(partAfterPause({ part: 0, parts })).toBe(1);
    expect(partAfterPause({ part: 0, parts: [{ stepSlugs: ["a"], pauseAfter: pause }] })).toBeNull();
    expect(runSentence({ status: "waiting", part: 0, parts }, "Production")).toBe("Waiting for a person in Production: Look.");
  });

  it("the starter never answers their own pause unless the step allows it", () => {
    expect(mayAnswerPause(pause, { userId: "u1", role: "owner", inResponsibleGroup: false }, "u1").ok).toBe(false);
    expect(mayAnswerPause({ ...pause, allowDeployer: true }, { userId: "u1", role: "owner", inResponsibleGroup: false }, "u1").ok).toBe(true);
    expect(mayAnswerPause(pause, { userId: "u2", role: "member", inResponsibleGroup: false }, "u1").ok).toBe(false);
    expect(mayAnswerPause({ ...pause, responsibleGroupId: "g" }, { userId: "u2", role: "member", inResponsibleGroup: true }, "u1").ok).toBe(true);
    expect(mayAnswerPause({ ...pause, responsibleGroupId: "g" }, { userId: "u2", role: "owner", inResponsibleGroup: false }, "u1").ok).toBe(false);
  });
});
