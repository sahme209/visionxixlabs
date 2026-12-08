import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  repos: vi.fn(), envs: vi.fn(), policies: vi.fn(), envOne: vi.fn(), create: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: db.repos },
  environment: { findMany: db.envs, findUnique: db.envOne },
  branchEnvironmentPolicy: { findMany: db.policies },
} }));
vi.mock("@/lib/releaseops/branchEnvironmentPolicyResponder", () => ({
  buildBranchEnvironmentPolicyCreateResponse: db.create,
  buildBranchEnvironmentPolicyListResponse: vi.fn(),
  normalizeRequiredCheckNames: () => [],
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: db.audit }));

import { applyRecommendedProductionRules } from "../branchPolicyHttp";

const owner = { organizationId: "org_1", userId: "u_1", isAdmin: true };

beforeEach(() => {
  vi.clearAllMocks();
  db.envs.mockResolvedValue([{ id: "env_s", name: "Staging", tier: "stage", slug: "staging" }, { id: "env_p", name: "Production", tier: "prod", slug: "production" }]);
  db.envOne.mockImplementation(async ({ where }: { where: { id: string } }) => ({ tier: where.id === "env_p" ? "prod" : "stage", organizationId: "org_1" }));
  db.policies.mockResolvedValue([]);
  db.create.mockImplementation(async () => ({ status: 201, body: { ok: true, data: { id: "pol_1" } } }));
  db.audit.mockResolvedValue(undefined);
});

describe("applyRecommendedProductionRules", () => {
  it("creates the production-minimum rule through the same checks and audit as a hand-made rule", async () => {
    db.repos.mockResolvedValue([{ id: "repo_1", defaultBranch: "main" }]);
    const r = await applyRecommendedProductionRules(owner, "desktop");
    expect(r).toEqual({ status: 200, body: { ok: true, data: { created: 1, promotesFrom: "Staging", reason: null } } });
    expect(db.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: "org_1", repositoryId: "repo_1", environmentId: "env_p", branchPattern: "main", requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: "env_s" }));
    expect(db.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "branch_validation.policy_created" }));
  });

  it("says why it added nothing, and never touches a pair that already has a rule", async () => {
    db.repos.mockResolvedValue([]);
    expect((await applyRecommendedProductionRules(owner, "cockpit")).body).toMatchObject({ data: { created: 0, reason: "no_repository" } });
    db.repos.mockResolvedValue([{ id: "repo_1", defaultBranch: "main" }]);
    db.policies.mockResolvedValue([{ repositoryId: "repo_1", environmentId: "env_p" }]);
    expect((await applyRecommendedProductionRules(owner, "cockpit")).body).toMatchObject({ data: { created: 0, reason: "already_has_rule" } });
    db.envs.mockResolvedValue([{ id: "env_p", name: "Production", tier: "prod", slug: "production" }]);
    expect((await applyRecommendedProductionRules(owner, "cockpit")).body).toMatchObject({ data: { created: 0, reason: "no_staging" } });
    expect(db.create).not.toHaveBeenCalled();
  });

  it("is owners and admins only", async () => {
    expect(await applyRecommendedProductionRules({ ...owner, isAdmin: false }, "desktop")).toEqual({ status: 403, body: { ok: false, error: "workspace_admin_required" } });
    expect(db.repos).not.toHaveBeenCalled();
  });
});
