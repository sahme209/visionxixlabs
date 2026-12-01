import { describe, expect, it } from "vitest";
import { planFromOctopusProcess } from "../importPlan";

const doc = {
  ProjectName: "Ledgerline Core",
  Environments: [{ Id: "e1", Name: "Dev" }, { Id: "e2", Name: "Staging" }, { Id: "e3", Name: "US-East" }, { Id: "e4", Name: "Production US" }, { Id: "e5", Name: "Production-US" }],
  Lifecycle: { Phases: [{ Name: "Dev", AutomaticDeploymentTargets: ["e1"] }, { Name: "Staging", OptionalDeploymentTargets: ["e2"] }, { Name: "Prod", OptionalDeploymentTargets: ["e3", "e4", "e5"] }] },
  DeploymentProcess: { Steps: [
    { Name: "Deploy", Actions: [{ Name: "Deploy package", ActionType: "Octopus.TentaclePackage", Environments: [] }] },
    { Name: "CAB", Actions: [{ Name: "CAB sign-off", ActionType: "Octopus.Manual", Environments: ["e3", "e4"], Properties: { "Octopus.Action.Manual.ResponsibleTeamIds": "Teams-CAB" } }] },
  ] },
  DeploymentFreezes: [{ Name: "Year-end close" }],
  Runbooks: [{ Name: "DB maintenance" }, { Name: "Cert rotation" }],
  LibraryVariableSets: [{ Name: "Shared" }],
  TenantVariables: [{ TenantId: "t1" }],
};

describe("Octopus import (customer round 20)", () => {
  const plan = planFromOctopusProcess(JSON.stringify(doc));
  it("treats the lifecycle's last phase as production and merges names that collapse to one slug", () => {
    expect(plan.environments.find((e) => e.name === "US-East")).toMatchObject({ tier: "prod", requiresApproval: true });
    expect(plan.environments.filter((e) => e.slug === "production-us")).toHaveLength(1);
    expect(plan.environments.map((e) => e.slug)).not.toContain("production-us-2");
    for (const step of plan.steps) for (const slug of step.environments) expect(plan.environments.map((e) => e.slug)).toContain(slug);
  });
  it("names everything it doesn't import, including who could approve", () => {
    const u = plan.unsupported.join("\n");
    for (const s of ["Deployment freezes", "Runbooks", "Library variable sets", "Tenant variables", "Teams-CAB", "merged into one", "lifecycle's last phase", "deploys a package to Tentacles"]) expect(u).toContain(s);
    expect(plan.steps.find((s) => s.sourceType === "Octopus.TentaclePackage")?.v19).toBe("script");
  });
});
