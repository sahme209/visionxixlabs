import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { validateCheck } from "../deploymentChecks";
import { CONFTEST, generateCheckWorkflow } from "../deploymentCheckWorkflow";
import { CHECK_LIBRARY } from "../checkLibrary";

const base = { key: "opa-policy", name: "OPA policy check", kind: "policy_conftest", stage: "validate", mode: "blocking" } as const;

describe("OPA policy check (Conftest)", () => {
  it("validates paths and the optional Rego package", () => {
    expect(validateCheck({ ...base, spec: { policyPath: "policy", targets: ["k8s/deploy.yaml"] } }).ok).toBe(true);
    expect(validateCheck({ ...base, spec: { policyPath: "policy", targets: ["k8s"], namespace: "kubernetes.deny" } }).ok).toBe(true);
    expect(validateCheck({ ...base, spec: { policyPath: "../etc", targets: ["k8s"] } }).ok).toBe(false);
    expect(validateCheck({ ...base, spec: { policyPath: "policy", targets: [] } }).ok).toBe(false);
    expect(validateCheck({ ...base, spec: { policyPath: "policy", targets: ["k8s"], namespace: "Main; rm -rf /" } }).ok).toBe(false);
  });
  it("is in the check library and the library entry validates", () => {
    const entry = CHECK_LIBRARY.find((e) => e.id === "opa-conftest");
    expect(entry && validateCheck(entry.check).ok).toBe(true);
  });
  it("generates a job that verifies Conftest's checksum and passes values only through env", () => {
    const wf = generateCheckWorkflow([{ ...base, enabled: true, version: 1, spec: { policyPath: "policy", targets: ["k8s/a.yaml", "tf/plan.json"], namespace: "main" } }]);
    expect(wf.included).toEqual(["opa-policy"]);
    expect(wf.yaml).toContain(`CONFTEST_SHA256: "${CONFTEST.sha256}"`);
    expect(wf.yaml).toContain('sha256sum -c -');
    expect(wf.yaml).toContain('POLICY_TARGETS: "k8s/a.yaml\\ntf/plan.json"');
    const doc = parse(wf.yaml) as { jobs: Record<string, { steps: { name?: string; run?: string }[] }> };
    const steps = doc.jobs.check_opa_policy.steps;
    const run = steps.find((s) => s.name === "Evaluate policies")!.run!;
    const dir = mkdtempSync(join(tmpdir(), "v19-conftest-"));
    writeFileSync(join(dir, "s.sh"), run);
    execFileSync("bash", ["-n", join(dir, "s.sh")]);
    expect(run).toContain('"$RUNNER_TEMP/conftest" "${args[@]}" -- "${targets[@]}"');
  });
});
