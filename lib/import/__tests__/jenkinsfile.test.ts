import { describe, expect, it } from "vitest";
import { planFromJenkinsfile, planImport, planQualifiesForGrace } from "../importPlan";

const JENKINSFILE = `
pipeline {
  agent any
  stages {
    stage('Build') {
      steps { sh 'npm ci && npm test' }
    }
    stage('Deploy to staging') {
      steps {
        sh "kubectl apply -f k8s/ -n staging"
      }
    }
    stage('Approve production') {
      steps { input message: 'Ship it to production?' }
    }
    stage("Deploy to production") {
      when { branch 'main' }
      steps {
        sh '''
          helm upgrade web ./chart --namespace prod
        '''
      }
    }
    stage('Release lambda') {
      steps { sh 'serverless deploy --stage prod' }
    }
    stage('Deploy docs site') {
      steps { echo 'publishing { braces } in a string' }
    }
  }
}
`;

describe("Jenkinsfile import", () => {
  const plan = planFromJenkinsfile(JENKINSFILE);
  it("turns deploy stages into environments and input steps into approvals", () => {
    expect(plan.environments.map((e) => [e.slug, e.tier, e.requiresApproval])).toEqual([
      ["staging", "stage", false], ["production", "prod", true], ["lambda", "dev", false], ["docs-site", "dev", false],
    ]);
  });
  it("maps each deploy stage's shell commands to a template and lists the rest", () => {
    expect(plan.steps.map((s) => [s.name, s.v19])).toEqual([
      ["Deploy to staging", "kubernetes"], ["Approve production", "approval"], ["Deploy to production", "kubernetes"],
      ["Release lambda", "serverless"], ["Deploy docs site", "manual"],
    ]);
    expect(plan.unsupported).toEqual(["Build (not a deploy stage)", "Deploy docs site (no recognized deploy command)"]);
  });
  it("is reachable through planImport, does not earn the switching months, and refuses non-pipelines", () => {
    expect(planImport("jenkins", JENKINSFILE).source).toBe("jenkins");
    expect(planQualifiesForGrace(plan)).toBe(false);
    expect(() => planFromJenkinsfile("node { sh 'make' }")).toThrow("import_unreadable");
    expect(() => planFromJenkinsfile("pipeline { stages { stage('Build') { steps { sh 'make' } } } }")).toThrow("import_unreadable");
    expect(() => planFromJenkinsfile("pipeline { stages { stage('Deploy to prod') { steps { ")).toThrow("import_unreadable");
  });
});
