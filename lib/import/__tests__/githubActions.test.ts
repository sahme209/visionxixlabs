import { describe, expect, it } from "vitest";
import { planFromGithubActionsWorkflow, planImport, planQualifiesForGrace } from "../importPlan";

const WORKFLOW = `
name: Deploy
on: { push: { branches: [main] } }
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: npm test
  staging:
    runs-on: ubuntu-latest
    environment: staging
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/amazon-ecs-deploy-task-definition@v2
  production:
    name: Ship to production
    needs: staging
    environment:
      name: production
      url: https://example.com
    steps:
      - run: kubectl rollout restart deploy/web
  preview:
    environment: \${{ github.head_ref }}
    steps:
      - run: echo hi
  docs:
    environment: docs-site
    steps:
      - uses: some/custom-action@v1
`;

describe("GitHub Actions workflow import", () => {
  const plan = planFromGithubActionsWorkflow(WORKFLOW);
  it("turns jobs with a fixed environment into V19 environments", () => {
    expect(plan.name).toBe("Deploy");
    expect(plan.environments.map((e) => [e.slug, e.tier, e.requiresApproval])).toEqual([["staging", "stage", false], ["production", "prod", false], ["docs-site", "dev", false]]);
  });
  it("maps the deploy step of each job and lists what it can't map", () => {
    expect(plan.steps.map((s) => [s.name, s.v19])).toEqual([["staging", "aws_ecs"], ["Ship to production", "kubernetes"], ["docs", "manual"]]);
    expect(plan.unsupported).toEqual(["docs (no recognized deploy step)"]);
  });
  it("does not earn the Harness/Octopus switching months", () => {
    expect(planQualifiesForGrace(plan)).toBe(false);
  });
  it("is reachable through planImport and refuses files with no environment jobs", () => {
    expect(planImport("github_actions", WORKFLOW).source).toBe("github_actions");
    expect(() => planFromGithubActionsWorkflow("name: x\njobs:\n  a:\n    steps: []\n")).toThrow("import_unreadable");
    expect(() => planFromGithubActionsWorkflow("not: [valid")).toThrow("import_unreadable");
  });
});
