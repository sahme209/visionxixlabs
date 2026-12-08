/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  ghRepos: vi.fn(), register: vi.fn(), applyRule: vi.fn(), saveTarget: vi.fn(), createKey: vi.fn(),
  createEnv: vi.fn(), approvals: vi.fn(), workflows: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: false, error: "unavailable" })),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", async (orig) => {
  const actual = await orig<typeof import("../../../desktop/src/lib/desktopClient")>();
  return { ...actual, desktopClient: Object.assign(Object.create(Object.getPrototypeOf(actual.desktopClient)), actual.desktopClient, {
    listGithubRepositories: m.ghRepos, registerRepository: m.register, applyRecommendedProductionRules: m.applyRule,
    saveWorkflowTarget: m.saveTarget, createApiKey: m.createKey, createEnvironment: m.createEnv, setEnvironmentApprovals: m.approvals, listGithubWorkflows: m.workflows,
  }) };
});
import { decideSelfServiceMint } from "../../security/selfServiceApiKeyPolicy";
import { DeployFix, REPORTING_KEY_DAYS, RegisterRepositoryInline, deployFixFor, deployWorkflowGuess } from "../../../desktop/src/components/deploy/DeployFixes";
import { createStarterEnvironments } from "../../../desktop/src/components/home/SetupChecklist";
import { humanError } from "../../../desktop/src/lib/errorMessages";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const env = (id: string, name: string, tier: string) => ({ id, slug: id, name, tier, displayOrder: 1, hasApprovalPolicy: false });
const staging = env("staging", "Staging", "stage");
const production = env("production", "Production", "prod");

describe("deployFixFor", () => {
  it("maps the refusals Deploy can fix in place, and only offers the Production rule on Production", () => {
    expect(deployFixFor("deployment_target_not_configured", staging)).toBe("workflow_target");
    expect(deployFixFor("ecs_workflow_missing", staging)).toBe("workflow_target");
    expect(deployFixFor("workflow_file_missing", production)).toBe("workflow_target");
    expect(deployFixFor("branch_policy_production_policy_required", production)).toBe("production_rule");
    expect(deployFixFor("branch_policy_production_policy_required", staging)).toBeNull();
    expect(deployFixFor("branch_policy_promotion_artifact_unverified", production)).toBe("build_digest");
    expect(deployFixFor("artifact_digest_required", production)).toBe("build_digest");
    expect(deployFixFor("branch_policy_promotion_required", production)).toBe("promotion");
    expect(deployFixFor("deploy_approval_required", production)).toBeNull();
    expect(deployFixFor(null, production)).toBeNull();
  });
});

describe("Production refusal wording", () => {
  it("no longer tells a Production deploy to skip promotion or to find a hidden Settings screen first", () => {
    expect(humanError("branch_policy_promotion_artifact_unverified", "")).not.toMatch(/or deploy without choosing an earlier deployment/);
    expect(humanError("branch_policy_promotion_artifact_unverified", "")).toMatch(/Production always needs this/);
    expect(humanError("branch_policy_production_policy_required", "")).toMatch(/apply the recommended rule on Deploy/);
  });
});

describe("DeployFix", () => {
  it("applies the recommended Production rule for this environment and repository, then rechecks", async () => {
    m.applyRule.mockResolvedValue({ ok: true, data: { created: 1, promotesFrom: "Staging", reason: null } });
    const onFixed = vi.fn();
    render(createElement(DeployFix, { kind: "production_rule", environment: production, environments: [staging, production], repositoryFullName: "acme/web", repositoryId: "repo_1", defaultBranch: "main", onFixed }));
    expect(screen.getByText(/Deploys only main, from a merged pull request with passing tests, after the same commit succeeded in Staging\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply the recommended rule" }));
    await waitFor(() => expect(onFixed).toHaveBeenCalled());
    expect(m.applyRule).toHaveBeenCalledWith({ environmentId: "production", repositoryId: "repo_1" });
  });

  it("says to create Staging first when there is nothing to promote from", () => {
    render(createElement(DeployFix, { kind: "production_rule", environment: production, environments: [production], repositoryFullName: "acme/web", repositoryId: "repo_1", defaultBranch: "main", onFixed: vi.fn() }));
    expect(screen.queryByRole("button", { name: "Apply the recommended rule" })).toBeNull();
    expect(screen.getByText(/no Staging yet/)).toBeTruthy();
  });

  it("offers the repository's own workflows, preselecting the deploy one, when the expected file is missing", async () => {
    m.workflows.mockResolvedValueOnce({ ok: true, data: { repositoryFullName: "acme/web", ref: "main", files: [{ name: "ci.yml", path: ".github/workflows/ci.yml", blobSha: "a" }, { name: "v19-deploy.yml", path: ".github/workflows/v19-deploy.yml", blobSha: "b" }] } });
    m.saveTarget.mockResolvedValue({ ok: true, data: { id: "t1" } });
    const onFixed = vi.fn();
    render(createElement(DeployFix, { kind: "workflow_target", environment: staging, environments: [staging], repositoryFullName: "acme/web", repositoryId: "repo_1", defaultBranch: "main", missing: true, onFixed }));
    expect(screen.getByText(/isn.t in acme\/web at this commit/)).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText("Deploy workflow file") as HTMLSelectElement).value).toBe("v19-deploy.yml"));
    expect(m.workflows).toHaveBeenCalledWith("acme/web", "main");
    fireEvent.click(screen.getByRole("button", { name: "Use this workflow" }));
    await waitFor(() => expect(onFixed).toHaveBeenCalled());
    expect(m.saveTarget).toHaveBeenCalledWith({ environmentId: "staging", repositoryFullName: "acme/web", workflowFile: "v19-deploy.yml" });
  });
  it("guesses the deploy workflow: one named for V19 first, then any deploy file, else none", () => {
    expect(deployWorkflowGuess(["ci.yml", "deploy-prod.yml", "v19-deploy.yml"])).toBe("v19-deploy.yml");
    expect(deployWorkflowGuess(["ci.yml", "Deploy.yaml"])).toBe("Deploy.yaml");
    expect(deployWorkflowGuess(["ci.yml"])).toBeNull();
  });
  it("saves the deploy workflow in place", async () => {
    m.saveTarget.mockResolvedValue({ ok: true, data: { id: "t1" } });
    const onFixed = vi.fn();
    render(createElement(DeployFix, { kind: "workflow_target", environment: staging, environments: [staging], repositoryFullName: "acme/web", repositoryId: "repo_1", defaultBranch: "main", onFixed }));
    fireEvent.change(screen.getByLabelText("Deploy workflow file"), { target: { value: "v19-deploy.yml" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this workflow" }));
    await waitFor(() => expect(onFixed).toHaveBeenCalled());
    expect(m.saveTarget).toHaveBeenCalledWith({ environmentId: "staging", repositoryFullName: "acme/web", workflowFile: "v19-deploy.yml" });
  });

  it("guides the build digest with a key that can only report check results", async () => {
    m.createKey.mockResolvedValue({ ok: true, data: { apiKey: { id: "k", prefix: "p", env: "live", scopes: ["checks:report"], expiresAt: null, plaintext: "v19_live_example", allowedCidrs: [] } } });
    render(createElement(DeployFix, { kind: "build_digest", environment: production, environments: [staging, production], repositoryFullName: "acme/web", repositoryId: "repo_1", defaultBranch: "main", onFixed: vi.fn() }));
    expect(screen.getByText(/\\"checkKey\\":\\"web-image\\"/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create a reporting key" }));
    await screen.findByText("v19_live_example");
    expect(m.createKey).toHaveBeenCalledWith(expect.objectContaining({ scopes: ["checks:report"], expiresInDays: REPORTING_KEY_DAYS }));
    // The request must pass the server's own self-service policy, not just the mock.
    expect(decideSelfServiceMint({ ...m.createKey.mock.calls[0][0], activeKeys: 0 }, new Date()).ok).toBe(true);
  });
});

describe("RegisterRepositoryInline", () => {
  it("registers a repository from the GitHub installation and gives Production its recommended rule", async () => {
    m.ghRepos.mockResolvedValue({ ok: true, data: { repositories: [{ id: "1", name: "web", fullName: "acme/web", owner: "acme", defaultBranch: "trunk", visibility: "private" }], totalCount: 1, truncated: false } });
    m.register.mockResolvedValue({ ok: true, data: { id: "repo_9", displayName: "acme/web", created: true } });
    m.applyRule.mockResolvedValue({ ok: true, data: { created: 1, promotesFrom: "Staging", reason: null } });
    const onRegistered = vi.fn();
    render(createElement(RegisterRepositoryInline, { onRegistered }));
    fireEvent.click(await screen.findByRole("button", { name: "Register repository" }));
    await waitFor(() => expect(onRegistered).toHaveBeenCalledWith("acme/web"));
    expect(m.register).toHaveBeenCalledWith({ provider: "github", remoteOwner: "acme", remoteName: "web", defaultBranch: "trunk" });
    expect(m.applyRule).toHaveBeenCalledWith({ repositoryId: "repo_9" });
  });
});

describe("createStarterEnvironments", () => {
  it("adds Production's recommended deploy rule after the environments and approval rule", async () => {
    m.createEnv.mockImplementation(async (e: { slug: string }) => ({ ok: true, data: { id: `env_${e.slug}` } }));
    m.approvals.mockResolvedValue({ ok: true, data: { level: 1, approversShort: 0 } });
    m.applyRule.mockResolvedValue({ ok: true, data: { created: 0, promotesFrom: "Staging", reason: "no_repository" } });
    await expect(createStarterEnvironments()).resolves.toEqual({ ok: true });
    expect(m.approvals).toHaveBeenCalledWith("env_production", 1);
    expect(m.applyRule).toHaveBeenCalledTimes(1);
    m.applyRule.mockResolvedValue({ ok: false, error: "branch_policies_unavailable" });
    expect(await createStarterEnvironments()).toMatchObject({ ok: false, message: expect.stringMatching(/deploy rule could not be added/) });
  });
});
