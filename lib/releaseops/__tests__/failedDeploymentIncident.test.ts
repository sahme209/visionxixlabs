/** TK01: a failed environment deployment opens (or updates) one deployment incident. */
import { describe, expect, it, vi } from "vitest";
import { deploymentIncidentId, incidentSeverityForTier, isFailedDeployment, recordFailedDeploymentIncident, type FailedDeploymentIncidentRepo } from "../failedDeploymentIncident";

const execution = { id: "exec_1", organizationId: "org", environmentId: "env_prod", repositoryFullName: "quarry/pay-api", sourceRef: "main", sourceCommitSha: "a".repeat(40), triggeredByUserId: "user_1" };

function repo(tier = "prod", release: { id: string } | null = null) {
  const upsert = vi.fn(async (args: { where: { id: string } }) => ({ id: args.where.id }));
  const r: FailedDeploymentIncidentRepo = {
    environment: { findFirst: vi.fn(async () => ({ name: "production", tier })) },
    release: { findFirst: vi.fn(async () => release) },
    deploymentIncident: { upsert },
  };
  return { r, upsert };
}

describe("failed deployment incident", () => {
  it("counts failed, timed-out and wrong-commit runs and any run whose rollback step ran", () => {
    for (const c of ["failure", "timed_out", "startup_failure", "source_mismatch"]) expect(isFailedDeployment(c, "not_started")).toBe(true);
    expect(isFailedDeployment("success", "succeeded")).toBe(true);
    expect(isFailedDeployment("success", "not_started")).toBe(false);
    expect(isFailedDeployment("cancelled", "not_started")).toBe(false);
    expect(isFailedDeployment(null, "unknown")).toBe(false);
  });

  it("derives severity from the environment tier", () => {
    expect(incidentSeverityForTier("prod")).toBe("high");
    expect(incidentSeverityForTier("prod", "failed")).toBe("critical");
    expect(incidentSeverityForTier("stage")).toBe("medium");
    expect(incidentSeverityForTier("dev")).toBe("low");
    expect(incidentSeverityForTier(undefined)).toBe("low");
  });

  it("opens an open, high-severity prod incident linked to the execution, with plain words", async () => {
    const { r, upsert } = repo("prod");
    const id = await recordFailedDeploymentIncident(r, { execution, conclusion: "failure", rollback: "succeeded", workflowUrl: "https://github.com/quarry/pay-api/actions/runs/7" });
    expect(id).toBe(deploymentIncidentId("exec_1"));
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,160}$/);
    const args = upsert.mock.calls[0][0] as unknown as { create: Record<string, unknown>; update: Record<string, unknown> };
    expect(args.create).toMatchObject({ organizationId: "org", releaseId: "exec_1", severity: "high", status: "open", reportedByUserId: "user_1", externalUrl: "https://github.com/quarry/pay-api/actions/runs/7", title: "Deployment to production failed" });
    expect(String(args.create.summary)).toContain("Rollback step ran and succeeded");
    expect(args.update).not.toHaveProperty("status");
  });

  it("links the recorded release for that commit and environment when one exists, and is stable across observations", async () => {
    const { r, upsert } = repo("dev", { id: "rel_9" });
    await recordFailedDeploymentIncident(r, { execution, conclusion: "timed_out", rollback: "not_started" });
    await recordFailedDeploymentIncident(r, { execution, conclusion: "timed_out", rollback: "not_started" });
    const calls = upsert.mock.calls.map(c => c[0] as unknown as { where: { id: string }; create: Record<string, unknown> });
    expect(calls[0].where.id).toBe(calls[1].where.id);
    expect(calls[0].create).toMatchObject({ releaseId: "rel_9", severity: "low", externalUrl: null });
  });

  it("does nothing for a successful run", async () => {
    const { r, upsert } = repo();
    expect(await recordFailedDeploymentIncident(r, { execution, conclusion: "success", rollback: "not_started" })).toBeNull();
    expect(upsert).not.toHaveBeenCalled();
  });
});
