import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  envFirst: vi.fn(async (): Promise<unknown> => ({ id: "env-prod", slug: "prod", name: "Production", tags: ["prod"] })),
  envMany: vi.fn(async (args: { where: { slug?: unknown } }): Promise<unknown[]> => args.where.slug
    ? [{ id: "env-stg", slug: "staging" }]
    : [{ id: "env-stg", slug: "staging", name: "Staging", tags: [] }, { id: "env-prod", slug: "prod", name: "Production", tags: ["merge:deployed:staging"] }]),
  update: vi.fn(async () => ({})),
  runs: vi.fn(async (): Promise<unknown[]> => []),
  releases: vi.fn(async (): Promise<unknown[]> => []),
  preview: vi.fn(async (): Promise<unknown> => null),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteOwner: "acme", remoteName: "api" }]),
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", repositoryId: "repo1", environment: { id: "env-prod", name: "Production", tags: ["merge:deployed:staging"] } }]),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: m.envFirst, findMany: m.envMany, update: m.update },
  deploymentExecution: { findMany: m.runs },
  hostingRollout: { findMany: m.releases, findFirst: m.preview },
  repository: { findMany: m.repos },
  branchEnvironmentPolicy: { findMany: m.policies },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { loadDeploymentEvidence } from "../deployEvidenceServer";
import { listDeployRules, setDeployRule } from "../deployRuleServer";

const HEAD = "C".repeat(40);

beforeEach(() => { vi.clearAllMocks(); });

describe("where the head commit deployed", () => {
  it("counts a successful governed deploy of the exact commit and repository, never a rollback", async () => {
    m.runs.mockResolvedValueOnce([{ environmentId: "env-stg" }]);
    expect(await loadDeploymentEvidence("o", "acme/api", { number: 7, headSha: HEAD }, ["staging"])).toEqual({ complete: true, deployed: ["staging"] });
    expect(m.runs).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      organizationId: "o", environmentId: { in: ["env-stg"] }, repositoryFullName: { equals: "acme/api", mode: "insensitive" },
      sourceCommitSha: "c".repeat(40), status: "completed", conclusion: "success", rollbackOfExecutionId: null,
    }) }));
  });

  it("counts a V19 Hosting release that became healthy, even if replaced since", async () => {
    m.releases.mockResolvedValueOnce([{ environmentId: "env-stg" }]);
    expect((await loadDeploymentEvidence("o", "acme/api", { number: 7, headSha: HEAD }, ["staging"])).deployed).toEqual(["staging"]);
    expect(m.releases).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ kind: "release", status: { in: ["healthy", "superseded"] }, commitSha: "c".repeat(40) }) }));
  });

  it("counts the pull request's preview only while it is healthy on this commit", async () => {
    m.preview.mockResolvedValueOnce({ id: "r1" });
    expect(await loadDeploymentEvidence("o", "acme/api", { number: 7, headSha: HEAD }, ["preview"])).toEqual({ complete: true, deployed: ["preview"] });
    expect(m.preview).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ kind: "preview", pullRequestNumber: 7, status: "healthy", removedAt: null }) }));
    expect(m.envMany).not.toHaveBeenCalled();
  });

  it("finds nothing deployed when nothing went out", async () => {
    expect(await loadDeploymentEvidence("o", "acme/api", { number: 7, headSha: HEAD }, ["staging", "preview"])).toEqual({ complete: true, deployed: [] });
  });

  it("is incomplete for an environment that no longer exists, a bad commit, or a failed read", async () => {
    m.envMany.mockResolvedValueOnce([]);
    expect((await loadDeploymentEvidence("o", "acme/api", { number: 7, headSha: HEAD }, ["staging"])).complete).toBe(false);
    expect((await loadDeploymentEvidence("o", "acme/api", { number: 7, headSha: "not a sha" }, ["staging"])).complete).toBe(false);
    m.runs.mockRejectedValueOnce(new Error("db down"));
    expect((await loadDeploymentEvidence("o", "acme/api", { number: 7, headSha: HEAD }, ["staging"])).complete).toBe(false);
  });
});

describe("deploy before merging settings", () => {
  it("lists each environment V19 Code repositories deploy to, with its targets and the choices", async () => {
    expect(await listDeployRules("o")).toEqual({
      environments: [{ environmentId: "env-prod", environment: "Production", slug: "prod", targets: ["staging"], branches: ["acme/api: main"] }],
      choices: [{ slug: "staging", name: "Staging" }, { slug: "prod", name: "Production" }],
    });
  });

  it("saves targets as tags, keeps other tags, and audits before and after", async () => {
    m.envMany.mockResolvedValueOnce([{ slug: "staging" }, { slug: "prod" }]);
    expect(await setDeployRule({ organizationId: "o", userId: "u1" }, "env-prod", ["staging", "preview"])).toEqual({ ok: true, changed: true });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "env-prod" }, data: { tags: ["prod", "merge:deployed:staging", "merge:deployed:preview"] } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.deploy_rule_changed", detailJson: { environment: "Production", before: [], after: ["staging", "preview"] } }));
  });

  it("refuses a deploy to itself, an unknown environment and another workspace's environment", async () => {
    m.envMany.mockResolvedValue([{ slug: "staging" }, { slug: "prod" }]);
    expect(await setDeployRule({ organizationId: "o", userId: "u1" }, "env-prod", ["prod"])).toEqual({ ok: false, error: "same_environment" });
    expect(await setDeployRule({ organizationId: "o", userId: "u1" }, "env-prod", ["eu"])).toEqual({ ok: false, error: "unknown_environment" });
    m.envFirst.mockResolvedValueOnce(null);
    expect(await setDeployRule({ organizationId: "o", userId: "u1" }, "other", ["staging"])).toEqual({ ok: false, error: "not_found" });
    expect(await setDeployRule({ organizationId: "o", userId: "u1" }, "env-prod", [])).toEqual({ ok: true, changed: false });
    expect(m.update).not.toHaveBeenCalled();
  });
});
