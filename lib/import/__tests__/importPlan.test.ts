import { describe, expect, it } from "vitest";
import { importGraceUntil, planFromHarnessPipeline, planFromOctopusProcess, planQualifiesForGrace, slugFor, tierForName } from "../importPlan";

const HARNESS = `
pipeline:
  name: Checkout service
  identifier: checkout
  stages:
    - stage:
        name: Deploy dev
        identifier: dev
        type: Deployment
        spec:
          deploymentType: Kubernetes
          service: { serviceRef: checkout }
          environment: { environmentRef: dev }
          execution:
            steps:
              - step: { name: Rollout, identifier: rollout, type: K8sRollingDeploy }
    - stage:
        name: Approve prod
        identifier: approve
        type: Approval
        spec:
          execution:
            steps:
              - step: { name: Release manager, type: HarnessApproval }
    - parallel:
        - stage:
            name: Deploy production
            identifier: prod
            type: Deployment
            spec:
              deploymentType: ECS
              environment: { environmentRef: production }
              execution:
                steps:
                  - stepGroup:
                      name: canary
                      steps:
                        - step: { name: ECS canary, type: EcsCanaryDeploy }
                        - step: { name: Smoke, type: ShellScript }
                        - step: { name: Custom thing, type: CustomPluginStep }
    - stage:
        name: Build
        type: CI
        spec: {}
`;

const OCTOPUS = JSON.stringify({
  ProjectName: "Payments",
  Environments: [{ Id: "Environments-1", Name: "Staging" }, { Id: "Environments-2", Name: "Production" }],
  Lifecycle: { Phases: [{ Name: "QA", AutomaticDeploymentTargets: ["Environments-3"] }] },
  Steps: [
    { Name: "Deploy", Actions: [{ Name: "Deploy to k8s", ActionType: "Octopus.KubernetesDeployContainers", Environments: ["Environments-1", "Environments-2"] }] },
    { Name: "Approve", Actions: [{ Name: "Approve prod", ActionType: "Octopus.Manual", Environments: ["Environments-2"] }] },
    { Name: "Notify", Actions: [{ Name: "Email team", ActionType: "Octopus.Email", Environments: [] }] },
  ],
});

describe("environment naming", () => {
  it("infers a tier from common environment names", () => {
    expect(tierForName("production")).toBe("prod");
    expect(tierForName("prod-eu")).toBe("prod");
    expect(tierForName("Pre-Prod")).toBe("preprod");
    expect(tierForName("staging")).toBe("stage");
    expect(tierForName("UAT")).toBe("uat");
    expect(tierForName("qa1")).toBe("qa");
    expect(tierForName("QA")).toBe("qa");
    expect(tierForName("integration test")).toBe("test");
    expect(tierForName("sandbox")).toBe("dev");
    expect(tierForName("productivity")).toBe("dev");
  });
  it("makes valid V19 slugs", () => {
    expect(slugFor("Prod (EU West)")).toBe("prod-eu-west");
    expect(slugFor("!!!")).toBe("env");
    expect(slugFor("x".repeat(50))).toHaveLength(32);
  });
});

describe("Harness pipeline import", () => {
  const plan = planFromHarnessPipeline(HARNESS);
  it("finds environments, including parallel stages, with tiers", () => {
    expect(plan.name).toBe("Checkout service");
    expect(plan.environments).toEqual([
      { slug: "dev", name: "dev", tier: "dev", requiresApproval: false },
      { slug: "production", name: "production", tier: "prod", requiresApproval: true },
    ]);
  });
  it("maps steps, including step groups, to V19 starting points", () => {
    expect(plan.steps.map((s) => [s.name, s.v19])).toEqual([
      ["Rollout", "kubernetes"], ["Approve prod", "approval"], ["ECS canary", "aws_ecs"], ["Smoke", "script"], ["Custom thing", "manual"],
    ]);
  });
  it("lists what it could not map", () => {
    expect(plan.unsupported).toEqual(["ECS canary (EcsCanaryDeploy): V19 deploys with your workflow; set up the canary or blue-green steps there", "Custom thing (CustomPluginStep)", "Build (CI stage)"]);
  });
  it("refuses non-pipeline input", () => {
    expect(() => planFromHarnessPipeline("hello: world")).toThrow("import_unreadable");
    expect(() => planFromHarnessPipeline("  ")).toThrow("import_empty");
    expect(() => planFromHarnessPipeline("x".repeat(600 * 1024))).toThrow("import_too_large");
  });
});

describe("Octopus deployment process import", () => {
  const plan = planFromOctopusProcess(OCTOPUS);
  it("resolves environment names and lifecycle phases", () => {
    expect(plan.name).toBe("Payments");
    expect(plan.environments).toEqual([
      { slug: "environments-3", name: "Environments-3", tier: "dev", requiresApproval: false },
      { slug: "staging", name: "Staging", tier: "stage", requiresApproval: false },
      { slug: "production", name: "Production", tier: "prod", requiresApproval: true },
    ]);
  });
  it("maps actions and marks manual interventions as approvals", () => {
    expect(plan.steps.map((s) => [s.name, s.v19, s.environments])).toEqual([
      ["Deploy to k8s", "kubernetes", ["staging", "production"]],
      ["Approve prod", "approval", ["production"]],
      ["Email team", "manual", []],
    ]);
    expect(plan.unsupported).toEqual(["Email team (Octopus.Email)"]);
  });
  it("accepts a wrapped DeploymentProcess and refuses other JSON", () => {
    expect(planFromOctopusProcess(JSON.stringify({ DeploymentProcess: { Steps: [] } })).steps).toEqual([]);
    expect(() => planFromOctopusProcess("{}")).toThrow("import_unreadable");
    expect(() => planFromOctopusProcess("not json")).toThrow("import_unreadable");
  });
});

describe("import grace period", () => {
  it("only counts imports that deploy somewhere", () => {
    expect(planQualifiesForGrace(planFromHarnessPipeline(HARNESS))).toBe(true);
    expect(planQualifiesForGrace({ source: "octopus", name: "x", environments: [], steps: [], unsupported: [] })).toBe(false);
    expect(planQualifiesForGrace({ source: "octopus", name: "x", environments: [{ slug: "p", name: "p", tier: "prod", requiresApproval: true }], steps: [{ name: "a", sourceType: "Octopus.Manual", v19: "approval", environments: ["p"] }], unsupported: [] })).toBe(false);
  });
  it("lasts 6 months from the first import", () => {
    expect(importGraceUntil(new Date("2027-08-15T10:00:00Z"))?.toISOString()).toBe("2028-02-15T10:00:00.000Z");
    expect(importGraceUntil(null)).toBeNull();
    expect(importGraceUntil(new Date("2027-08-31T09:00:00Z"))?.toISOString()).toBe("2028-02-29T09:00:00.000Z");
    // An import before charging starts still gets 6 charge-free months.
    expect(importGraceUntil(new Date("2026-12-01T00:00:00Z"))?.toISOString()).toBe("2028-01-01T00:00:00.000Z");
  });
});

describe("Harness approvals before a parallel group", () => {
  const yaml = [
    "pipeline:",
    "  name: Multi region",
    "  stages:",
    "    - stage:",
    "        name: Approve prod",
    "        type: Approval",
    "        spec:",
    "          execution:",
    "            steps:",
    "              - step:",
    "                  name: Two approvers",
    "                  type: HarnessApproval",
    "                  spec:",
    "                    approvers:",
    "                      minimumCount: 2",
    "                      disallowPipelineExecutor: true",
    "    - parallel:",
    "        - stage:",
    "            name: Prod US",
    "            type: Deployment",
    "            spec: { environment: { environmentRef: production } }",
    "        - stage:",
    "            name: Prod EU",
    "            type: Deployment",
    "            spec: { environment: { environmentRef: prod-eu } }",
  ].join("\n");
  it("gates every stage of the group and keeps the approver count", () => {
    const plan = planFromHarnessPipeline(yaml);
    expect(plan.environments.map((e) => [e.slug, e.requiresApproval, e.approvalsRequired])).toEqual([["production", true, 2], ["prod-eu", true, 2]]);
    expect(plan.unsupported.some((u) => u.includes("can't approve"))).toBe(true);
  });
});
