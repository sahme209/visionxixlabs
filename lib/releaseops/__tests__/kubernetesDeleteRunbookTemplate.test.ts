import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import { DELETABLE_KINDS, kubernetesDeleteRunbookWorkflow } from "../kubernetesDeleteRunbookTemplate";

describe("Kubernetes delete runbook template", () => {
  it.each([...DELETABLE_KINDS])("generates a runbook workflow for %s that V19's runbook dispatch can start", (kind) => {
    const r = kubernetesDeleteRunbookWorkflow({ namespace: "shop", kind, name: "old-checkout" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const doc = parse(r.yaml);
    // Exactly the inputs runbookRuns.dispatchRunbookRun sends.
    expect(Object.keys(doc.on.workflow_dispatch.inputs).sort()).toEqual(["environment", "reason", "runbook", "v19_runbook_run"]);
    expect(doc.permissions).toEqual({ contents: "read" });
    expect(doc.jobs.delete.env).toMatchObject({ NS: "shop", KIND: kind, NAME: "old-checkout" });
    expect(r.yaml).not.toMatch(/uses:/);
    expect(r.yaml).toContain("--dry-run=server");
    expect(r.yaml).toContain("secrets.KUBE_CONFIG");
    // Free text reaches the shell only through the environment.
    expect(r.yaml).not.toMatch(/run: .*\$\{\{/);
    const steps: { run?: string }[] = doc.jobs.delete.steps;
    expect(steps.every((s) => !s.run?.includes("${{"))).toBe(true);
    for (const s of steps) execFileSync("bash", ["-n", "-c", s.run ?? ""]); // every step is valid bash
    expect(r.filename).toBe(`v19-runbook-delete-${kind}-old-checkout.yml`);
  });

  it.each([
    [{ kind: "namespace" }, "Kind must be"],
    [{ kind: "secret" }, "Kind must be"],
    [{ kind: "persistentvolumeclaim" }, "Kind must be"],
    [{ kind: "all" }, "Kind must be"],
    [{ namespace: "kube-system" }, "System namespaces"],
    [{ namespace: "Shop" }, "Namespace must be"],
    [{ name: "a; rm -rf /" }, "Name must be"],
    [{ name: "-l app=x" }, "Name must be"],
  ])("refuses %o", (over, error) => {
    const r = kubernetesDeleteRunbookWorkflow({ namespace: "shop", kind: "deployment", name: "old", ...over });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toContain(error);
  });

  it("bounds the delete timeout", () => {
    const r = kubernetesDeleteRunbookWorkflow({ namespace: "shop", kind: "job", name: "migrate", timeoutMinutes: 999 });
    expect(r.ok && r.yaml).toContain("--timeout=30m");
  });
});
