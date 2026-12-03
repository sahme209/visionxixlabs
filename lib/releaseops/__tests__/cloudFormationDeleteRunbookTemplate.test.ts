import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import { cloudFormationDeleteRunbookWorkflow } from "../cloudFormationDeleteRunbookTemplate";

describe("CloudFormation stack delete runbook template", () => {
  it("generates a runbook workflow V19's runbook dispatch can start", () => {
    const r = cloudFormationDeleteRunbookWorkflow({ stack: "orders-preview-42", region: "us-east-1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const doc = parse(r.yaml);
    // Exactly the inputs runbookRuns.dispatchRunbookRun sends.
    expect(Object.keys(doc.on.workflow_dispatch.inputs).sort()).toEqual(["environment", "reason", "runbook", "v19_runbook_run"]);
    expect(doc.permissions).toEqual({ contents: "read", "id-token": "write" });
    expect(doc.jobs.delete.env).toMatchObject({ STACK: "orders-preview-42", AWS_REGION: "us-east-1" });
    for (const uses of r.yaml.match(/uses: \S+/g) ?? []) expect(uses).toMatch(/@[0-9a-f]{40}$/);
    expect(r.yaml).not.toMatch(/secrets\./);
    expect(r.yaml).toContain("EnableTerminationProtection");
    expect(r.yaml).toContain("wait stack-delete-complete");
    const steps: { name: string; run?: string }[] = doc.jobs.delete.steps;
    // The run id is checked before AWS is touched, and free text reaches the shell only through the environment.
    expect(steps[0].run).toContain("RUN_ID");
    expect(steps.every((s) => !s.run?.includes("${{"))).toBe(true);
    for (const s of steps) if (s.run) execFileSync("bash", ["-n", "-c", s.run]);
    expect(r.filename).toBe("v19-runbook-delete-stack-orders-preview-42.yml");
  });

  it("refuses a run V19 did not start", () => {
    const r = cloudFormationDeleteRunbookWorkflow({ stack: "orders", region: "us-east-1" });
    const first = r.ok ? parse(r.yaml).jobs.delete.steps[0].run as string : "";
    for (const id of ["", "$(id)", "a b"]) {
      expect(() => execFileSync("bash", ["-c", first], { env: { RUN_ID: id } as unknown as NodeJS.ProcessEnv, stdio: "ignore" })).toThrow();
    }
    expect(() => execFileSync("bash", ["-c", first], { env: { RUN_ID: "cmrun123" } as unknown as NodeJS.ProcessEnv, stdio: "ignore" })).not.toThrow();
  });

  it.each([
    [{ stack: "orders*" }, "stack name"],
    [{ stack: "1orders" }, "stack name"],
    [{ stack: "a; rm -rf /" }, "stack name"],
    [{ stack: "x".repeat(129) }, "stack name"],
    [{ region: "us-east" }, "AWS region"],
    [{ region: "us-east-1; id" }, "AWS region"],
  ])("refuses %o", (over, error) => {
    const r = cloudFormationDeleteRunbookWorkflow({ stack: "orders", region: "us-east-1", ...over });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toContain(error);
  });

  it("bounds the delete timeout", () => {
    const r = cloudFormationDeleteRunbookWorkflow({ stack: "orders", region: "eu-west-2", timeoutMinutes: 999 });
    expect(r.ok && r.yaml).toContain("timeout 120m");
  });
});
