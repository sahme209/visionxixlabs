import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  policies: vi.fn(async (): Promise<unknown[]> => []),
  envs: vi.fn(async (): Promise<unknown[]> => []),
  webhook: vi.fn(async () => ({})),
  execution: vi.fn(async (): Promise<unknown> => ({ outputs: { db_host: "db.stg.acme.com", build: "412", junk: 3 }, tags: ["release:2.4"] })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { branchEnvironmentPolicy: { findMany: m.policies }, environment: { findMany: m.envs }, deploymentExecution: { findFirst: m.execution } } }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));

import { announceDeploymentOutcome } from "../deploymentOutcomeEvents";

const ex = { id: "dep_1", organizationId: "o", environmentId: "env_stg", repositoryFullName: "acme/api", sourceCommitSha: "a".repeat(40), sourceRef: "main", workflowUrl: "https://github.com/acme/api/actions/runs/1" };

describe("announceDeploymentOutcome", () => {
  beforeEach(() => vi.clearAllMocks());

  it("names the environments that promote from a successful deployment", async () => {
    m.policies.mockResolvedValue([{ environmentId: "env_prod" }, { environmentId: "env_prod" }]);
    m.envs.mockResolvedValue([{ id: "env_prod", slug: "production" }]);
    await announceDeploymentOutcome(ex, "success");
    expect(m.policies).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", requirePromotionFromEnvironmentId: "env_stg" } }));
    expect(m.envs).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", id: { in: ["env_prod"] } } }));
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "o", eventKind: "deployment.succeeded", data: expect.objectContaining({ deploymentExecutionId: "dep_1", nextEnvironments: [{ id: "env_prod", slug: "production" }], outputs: { db_host: "db.stg.acme.com", build: "412" }, tags: ["release:2.4"] }) }));
  });

  it("announces anything else as failed, without promotion hints", async () => {
    await announceDeploymentOutcome(ex, "source_mismatch");
    expect(m.policies).not.toHaveBeenCalled();
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "deployment.failed", data: expect.not.objectContaining({ nextEnvironments: expect.anything() }) }));
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ tags: ["release:2.4"] }) }));
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ data: expect.not.objectContaining({ outputs: expect.anything() }) }));
  });

  it("still announces when the promotion lookup fails", async () => {
    m.policies.mockRejectedValue(new Error("down"));
    m.execution.mockRejectedValueOnce(new Error("down"));
    await announceDeploymentOutcome(ex, "success");
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "deployment.succeeded", data: expect.objectContaining({ nextEnvironments: [], outputs: {} }) }));
  });
});
