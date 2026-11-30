import { describe, expect, it } from "vitest";
import { planFromOctopusOcl, planImport } from "../importPlan";

const OCL = `
step "deploy-web" {
    name = "Deploy web"

    action {
        action_type = "Octopus.KubernetesDeployContainers"
        environments = ["staging", "production"]
        properties = {
            Octopus.Action.KubernetesContainers.DeploymentName = "web"
        }
    }
}

step "approve-production" {
    name = "Approve production"

    action {
        action_type = "Octopus.Manual"
        environments = ["production"]
    }
}

step "notify" {
    name = "Notify team"

    action {
        action_type = "Octopus.Email"
    }
}
`;

describe("Octopus Config-as-Code (OCL) import", () => {
  const plan = planFromOctopusOcl(OCL);
  it("reads steps, action types and environment slugs", () => {
    expect(plan.environments).toEqual([
      { slug: "staging", name: "staging", tier: "stage", requiresApproval: false },
      { slug: "production", name: "production", tier: "prod", requiresApproval: true },
    ]);
    expect(plan.steps.map((s) => [s.name, s.v19, s.environments])).toEqual([
      ["Deploy web", "kubernetes", ["staging", "production"]],
      ["Approve production", "approval", ["production"]],
      ["Notify team", "manual", ["staging", "production"]],
    ]);
    expect(plan.unsupported).toEqual(["Notify team (Octopus.Email)"]);
  });
  it("is picked automatically for Octopus input that is not JSON", () => {
    expect(planImport("octopus", OCL).steps).toHaveLength(3);
    expect(planImport("octopus", JSON.stringify({ Steps: [] })).steps).toEqual([]);
  });
  it("refuses text with no steps or unbalanced braces", () => {
    expect(() => planFromOctopusOcl("hello world")).toThrow("import_unreadable");
    expect(() => planFromOctopusOcl('step "x" {\n  action {\n')).toThrow("import_unreadable");
  });
});
