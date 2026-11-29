import { describe, expect, it } from "vitest";
import { planFromGitlabCi, planImport, planQualifiesForGrace } from "../importPlan";

const CI = `
stages: [test, deploy]
variables: { APP: web }
.deploy_template: &deploy
  image: bitnami/kubectl
  script:
    - kubectl apply -f k8s/
test:
  stage: test
  script: [npm test]
deploy_staging:
  <<: *deploy
  stage: deploy
  environment: staging
deploy_production:
  <<: *deploy
  stage: deploy
  environment:
    name: production
    url: https://example.com
  when: manual
review:
  environment:
    name: review/$CI_COMMIT_REF_SLUG
  script: [./deploy-review.sh]
stop_production:
  environment: { name: production, action: stop }
  script: [./stop.sh]
lambda:
  environment: functions
  script:
    - serverless deploy --stage prod
`;

describe("GitLab CI import", () => {
  const plan = planFromGitlabCi(CI);
  it("turns environment jobs into V19 environments and marks manual jobs as needing approval", () => {
    expect(plan.environments.map((e) => [e.slug, e.tier, e.requiresApproval])).toEqual([["staging", "stage", false], ["production", "prod", true], ["functions", "dev", false]]);
  });
  it("maps scripts (including YAML anchors) to templates and skips dynamic and stop jobs", () => {
    expect(plan.steps.map((s) => [s.name, s.v19])).toEqual([["deploy_staging", "kubernetes"], ["deploy_production", "kubernetes"], ["lambda", "serverless"]]);
  });
  it("does not earn the switching months, and refuses files with no environment jobs", () => {
    expect(planQualifiesForGrace(plan)).toBe(false);
    expect(planImport("gitlab_ci", CI).source).toBe("gitlab_ci");
    expect(() => planFromGitlabCi("test:\n  script: [npm test]\n")).toThrow("import_unreadable");
  });
});
