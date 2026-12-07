import { describe, expect, it } from "vitest";
import { blockedEvent } from "./gitlabFixtures";
import { gitlabApprovalRequest, gitlabExternalKey, gitlabOrigin, parseGitlabDeploymentEvent } from "../gitlabDeployment";


describe("GitLab deployment webhook", () => {
  it("reads a blocked deployment", () => {
    const r = parseGitlabDeploymentEvent(blockedEvent());
    expect(r).toEqual({ ok: true, value: { origin: "https://gitlab.example.com", projectId: 30, deploymentId: 15, environment: "production", status: "blocked", projectPath: "acme/web", sha: "279484c09fbe69ededfced8c1bb6e6d24616b468", triggeredBy: "dana", commitTitle: "Ship checkout" } });
    expect(r.ok && gitlabExternalKey(r.value)).toBe("https://gitlab.example.com:30:15");
  });
  it("ignores other events and refuses incomplete or non-https ones", () => {
    expect(parseGitlabDeploymentEvent({ object_kind: "push" })).toEqual({ ok: false, error: "not_a_deployment_event" });
    expect(parseGitlabDeploymentEvent(blockedEvent({ deployment_id: "15" }))).toEqual({ ok: false, error: "missing_deployment_fields" });
    expect(parseGitlabDeploymentEvent(blockedEvent({ project: { id: 30, web_url: "http://gitlab.example.com/acme/web" } }))).toEqual({ ok: false, error: "missing_deployment_fields" });
  });
  it("accepts only https origins on standard or unprivileged ports", () => {
    expect(gitlabOrigin("https://GitLab.com/")).toBe("https://gitlab.com");
    expect(gitlabOrigin("https://git.acme.example:8443/x")).toBe("https://git.acme.example:8443");
    expect(gitlabOrigin("https://git.acme.example:22")).toBeNull();
    expect(gitlabOrigin("https://u:p@gitlab.com")).toBeNull();
    expect(gitlabOrigin("ftp://gitlab.com")).toBeNull();
  });
  it("approves or rejects through the deployment approval API as the approver user", () => {
    const { url, init } = gitlabApprovalRequest({ origin: "https://gitlab.example.com", projectId: 30, deploymentId: 15, connectionId: "c1" }, "glpat-xyz", "failed", "Not approved in V19: rejected");
    expect(url).toBe("https://gitlab.example.com/api/v4/projects/30/deployments/15/approval");
    expect(init.headers["PRIVATE-TOKEN"]).toBe("glpat-xyz");
    expect(JSON.parse(init.body)).toEqual({ status: "rejected", comment: "Not approved in V19: rejected" });
  });
});
