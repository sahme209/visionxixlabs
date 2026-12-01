import { describe, expect, it } from "vitest";
import { buildClaims, credentialsGoverned, matchRunningDeployment, subjectFor, TOKEN_TTL_SECONDS } from "../deployToken";

const now = new Date("2026-12-01T12:00:00Z");
const dep = (over: Partial<{ id: string; status: string; workflowRunId: string | null; createdAt: Date }> = {}) => ({ id: "d1", status: "in_progress", workflowRunId: "77", createdAt: new Date(now.getTime() - 60_000), repositoryFullName: "acme/api", ...over });

describe("deploy token", () => {
  it("reads the governed tag and builds subjects", () => {
    expect(credentialsGoverned(["credentials:governed"])).toBe(true);
    expect(credentialsGoverned(undefined)).toBe(false);
    expect(subjectFor("o1", "prod", true)).toBe("org:o1:env:prod:governed");
    expect(subjectFor("o1", "prod", false)).toBe("org:o1:env:prod");
  });

  it("builds short-lived claims", () => {
    const c = buildClaims({ organizationId: "o1", environmentSlug: "prod", tier: "prod", governed: true, audience: "sts.amazonaws.com", actorUserId: "u1", repository: "acme/api", deploymentId: "d1", now, jti: "j" });
    expect(c.exp - c.iat).toBe(TOKEN_TTL_SECONDS);
    expect(c).toMatchObject({ sub: "org:o1:env:prod:governed", aud: "sts.amazonaws.com", repository: "acme/api", deployment_id: "d1", iss: "https://visionxixlabs.com/oidc" });
  });

  it("matches only a running deployment", () => {
    expect(matchRunningDeployment({ deployments: [dep()], workflowRunId: "77", now })).toMatchObject({ ok: true });
    expect(matchRunningDeployment({ deployments: [dep()], deploymentId: "d1", now })).toMatchObject({ ok: true });
    expect(matchRunningDeployment({ deployments: [dep()], now })).toEqual({ ok: false, error: "no_running_deployment" });
    expect(matchRunningDeployment({ deployments: [dep({ status: "completed" })], deploymentId: "d1", now })).toEqual({ ok: false, error: "deployment_not_running" });
    expect(matchRunningDeployment({ deployments: [dep()], deploymentId: "d1", workflowRunId: "78", now })).toEqual({ ok: false, error: "workflow_run_mismatch" });
    expect(matchRunningDeployment({ deployments: [dep({ createdAt: new Date(now.getTime() - 4 * 3_600_000) })], deploymentId: "d1", now })).toEqual({ ok: false, error: "deployment_not_running" });
  });

  it("accepts a deployment with no known run only during the grace period", () => {
    expect(matchRunningDeployment({ deployments: [dep({ workflowRunId: null, status: "reserved" })], deploymentId: "d1", now })).toMatchObject({ ok: true });
    expect(matchRunningDeployment({ deployments: [dep({ workflowRunId: null, createdAt: new Date(now.getTime() - 20 * 60_000) })], deploymentId: "d1", now })).toEqual({ ok: false, error: "workflow_run_mismatch" });
  });
});
