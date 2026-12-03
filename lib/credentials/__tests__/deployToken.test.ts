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

describe("agent credentials", () => {
  const approved = { status: "approved", policyDecision: "require_approval", decidedByUserId: "u1", outcome: null, actionKind: "infra_change", environmentId: "env1", expiresAt: new Date(now.getTime() + 60_000) };

  it("issues only for a person's approval of an eligible action in a named environment", async () => {
    const { agentCredentialEligibility } = await import("../deployToken");
    expect(agentCredentialEligibility(approved, now)).toEqual({ ok: true });
    expect(agentCredentialEligibility({ ...approved, policyDecision: "allow" }, now)).toEqual({ ok: false, error: "not_approved_by_a_person" });
    expect(agentCredentialEligibility({ ...approved, status: "pending" }, now)).toEqual({ ok: false, error: "not_approved_by_a_person" });
    expect(agentCredentialEligibility({ ...approved, decidedByUserId: null }, now)).toEqual({ ok: false, error: "not_approved_by_a_person" });
    expect(agentCredentialEligibility({ ...approved, status: "completed", outcome: "succeeded" }, now)).toEqual({ ok: false, error: "already_settled" });
    expect(agentCredentialEligibility({ ...approved, expiresAt: now }, now)).toEqual({ ok: false, error: "expired" });
    expect(agentCredentialEligibility({ ...approved, actionKind: "secret_access" }, now)).toEqual({ ok: false, error: "action_not_eligible" });
    expect(agentCredentialEligibility({ ...approved, actionKind: "merge" }, now)).toEqual({ ok: false, error: "action_not_eligible" });
    expect(agentCredentialEligibility({ ...approved, environmentId: null }, now)).toEqual({ ok: false, error: "environment_not_named" });
  });

  it("gives agent tokens their own subject, never the governed deploy subject", async () => {
    const { agentSubjectFor } = await import("../deployToken");
    const c = buildClaims({ organizationId: "o1", environmentSlug: "prod", tier: "prod", governed: true, audience: "sts.amazonaws.com", actorUserId: "u1", agent: { requestId: "r1", actionKind: "infra_change" }, now, jti: "j" });
    expect(c.sub).toBe("org:o1:env:prod:agent");
    expect(c.sub).toBe(agentSubjectFor("o1", "prod"));
    expect(c.sub.endsWith(":governed")).toBe(false);
    expect(c).toMatchObject({ agent_request: "r1", agent_action: "infra_change", actor: "u1" });
    expect(c.exp - c.iat).toBe(TOKEN_TTL_SECONDS);
    expect(buildClaims({ organizationId: "o1", environmentSlug: "prod", tier: "prod", governed: true, audience: "a", actorUserId: "u1", now, jti: "j" })).not.toHaveProperty("agent_request");
  });
});
