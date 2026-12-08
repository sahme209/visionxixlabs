import { describe, expect, it } from "vitest";

import { explainWorkflowDispatchFailure, v19WorkflowInputs, workflowDispatchFit, workflowFitMessage } from "../workflowDispatchFit";

const sha = "a".repeat(40);
const sent = (slug = "development", variables = false) => v19WorkflowInputs({ environmentSlug: slug, commitSha: sha, variables });

// The sandbox's hand-written workflow: a choice of staging/production and a boolean, no V19 inputs.
const handWritten = `name: Deploy
on:
  workflow_dispatch:
    inputs:
      environment:
        type: choice
        options: [staging, production]
        default: staging
      fail:
        type: boolean
        default: false
jobs: {}
`;
// The sandbox's V19 workflow: the four V19 inputs, three required, no v19_variables.
const v19Made = `name: V19 deploy
on:
  workflow_dispatch:
    inputs:
      environment: { required: true, type: string }
      commit: { required: true, type: string }
      digest: { required: false, type: string, default: "" }
      v19_execution: { required: true, type: string }
jobs: {}
`;

describe("workflowDispatchFit", () => {
  it("accepts a workflow made for V19", () => {
    expect(workflowDispatchFit(v19Made, sent())).toEqual([]);
  });
  it("names the V19 inputs a hand-written workflow doesn't declare, and the choice V19's environment isn't in", () => {
    const problems = workflowDispatchFit(handWritten, sent());
    expect(problems).toEqual([
      { kind: "unexpected_inputs", names: ["commit", "digest", "v19_execution"] },
      { kind: "value_not_allowed", name: "environment", value: "development", options: ["staging", "production"] },
    ]);
  });
  it("catches v19_variables when the environment sends variables but the file doesn't declare it", () => {
    expect(workflowDispatchFit(v19Made, sent("development", true))).toEqual([{ kind: "unexpected_inputs", names: ["v19_variables"] }]);
  });
  it("says when there is no workflow_dispatch trigger", () => {
    expect(workflowDispatchFit("on: push\njobs: {}\n", sent())).toEqual([{ kind: "no_dispatch_trigger" }]);
    expect(workflowDispatchFit("on: [push, pull_request]\n", sent())).toEqual([{ kind: "no_dispatch_trigger" }]);
  });
  it("accepts a bare workflow_dispatch trigger only when V19 sends nothing it doesn't list", () => {
    expect(workflowDispatchFit("on: workflow_dispatch\n", {})).toEqual([]);
    expect(workflowDispatchFit("on: workflow_dispatch\n", sent())[0]).toMatchObject({ kind: "unexpected_inputs" });
  });
  it("finds required inputs V19 leaves out, and typed inputs that can't hold a commit", () => {
    const file = `on:\n  workflow_dispatch:\n    inputs:\n      environment: {type: string}\n      commit: {type: boolean}\n      digest: {type: string}\n      v19_execution: {type: string}\n      ticket: {required: true, type: string}\n`;
    expect(workflowDispatchFit(file, sent())).toEqual([
      { kind: "missing_required", names: ["ticket"] },
      { kind: "wrong_type", name: "commit", type: "boolean" },
    ]);
  });
  it("is unknown (never a refusal) when the file isn't a readable workflow", () => {
    expect(workflowDispatchFit("::: not yaml [", sent())).toBe("unknown");
    expect(workflowDispatchFit("- a\n- b\n", sent())).toBe("unknown");
  });
  it("writes one actionable paragraph naming the file", () => {
    const text = workflowFitMessage(workflowDispatchFit(handWritten, sent()) as never, "deploy.yml");
    expect(text).toContain('deploy.yml doesn\'t declare the inputs "commit", "digest", "v19_execution"');
    expect(text).toContain('only accepts "staging" and "production" for "environment"');
    expect(text.endsWith("Nothing was deployed.")).toBe(true);
  });
});

describe("explainWorkflowDispatchFailure", () => {
  const gh = (status: number, message: string) => `workflow_dispatch_failed: github_${status}: ${JSON.stringify({ message, documentation_url: "https://docs.github.com/rest" })}`;
  it("names the inputs GitHub said were unexpected", () => {
    expect(explainWorkflowDispatchFailure(gh(422, 'Unexpected inputs provided: ["commit", "digest", "v19_execution"]'), "deploy.yml"))
      .toContain('deploy.yml doesn\'t declare the inputs "commit", "digest", "v19_execution"');
  });
  it("reads GitHub's message even when the body was cut short", () => {
    const cut = 'workflow_dispatch_failed: github_422: {"message":"Unexpected inputs provided: [\\"v19_variables\\"]","documentation_url":"https://docs.git';
    expect(explainWorkflowDispatchFailure(cut, "v19-deploy.yml")).toContain('doesn\'t declare the input "v19_variables"');
  });
  it("explains a missing trigger, a missing required input and a value outside a choice", () => {
    expect(explainWorkflowDispatchFailure(gh(422, "Workflow does not have 'workflow_dispatch' trigger"), "ci.yml")).toContain("has no workflow_dispatch trigger");
    expect(explainWorkflowDispatchFailure(gh(422, "Required input 'ticket' not provided"), "ci.yml")).toContain('requires "ticket"');
    expect(explainWorkflowDispatchFailure(gh(422, "Provided value 'development' for input 'environment' not in the list of allowed values"), "deploy.yml")).toContain('V19 sent "development"');
  });
  it("tells permission, missing-file and sign-in problems apart", () => {
    expect(explainWorkflowDispatchFailure(gh(404, "Not Found"), "deploy.yml")).toContain("couldn't find deploy.yml");
    expect(explainWorkflowDispatchFailure(gh(403, "Resource not accessible by integration"), "deploy.yml")).toContain("Actions: Read and write");
    expect(explainWorkflowDispatchFailure(gh(403, "API rate limit exceeded"), "deploy.yml")).toContain("rate-limiting");
    expect(explainWorkflowDispatchFailure(gh(401, "Bad credentials"), "deploy.yml")).toContain("Reconnect the GitHub App");
  });
  it("never blames GitHub or the workflow when V19's own pre-write check failed", () => {
    const text = explainWorkflowDispatchFailure("workflow_dispatch_failed: github_write_authority_unavailable", "deploy.yml");
    expect(text).toContain("nothing was sent to GitHub");
    expect(text).not.toContain("deploy.yml");
  });
  it("keeps GitHub's own words for anything else", () => {
    expect(explainWorkflowDispatchFailure(gh(422, "Something new"), "deploy.yml")).toBe("GitHub refused to start deploy.yml: Something new Nothing was deployed.");
  });
});
