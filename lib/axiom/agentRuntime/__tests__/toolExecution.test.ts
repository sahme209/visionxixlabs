import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveTenantScopedToken: vi.fn(),
  getLatestWorkflowRun: vi.fn(),
  listRepositoryFiles: vi.fn(),
  getFile: vi.fn(),
  listOpenPullsForAgent: vi.fn(),
  readPullForAgent: vi.fn(),
  readCommitHistoryForAgent: vi.fn(),
  compareRefsForAgent: vi.fn(),
}));

vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({
  resolveTenantScopedToken: mocks.resolveTenantScopedToken,
  parseRepositoryFullName: (value: string) => {
    const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(value);
    return match ? { owner: match[1], repo: match[2] } : null;
  },
}));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({
  getLatestWorkflowRun: mocks.getLatestWorkflowRun,
  listRepositoryFiles: mocks.listRepositoryFiles,
  getFile: mocks.getFile,
  listOpenPullsForAgent: mocks.listOpenPullsForAgent,
  readPullForAgent: mocks.readPullForAgent,
  readCommitHistoryForAgent: mocks.readCommitHistoryForAgent,
  compareRefsForAgent: mocks.compareRefsForAgent,
}));

import { executeReadOnlyTool, isProdEnvironmentTarget, type ToolExecutionRepo } from "../toolExecution";

function toolRepo(overrides: Partial<ToolExecutionRepo> = {}): ToolExecutionRepo {
  return {
    environment: { findMany: vi.fn(async () => []) },
    deploymentExecution: { findMany: vi.fn(async () => []) },
    connectorSetupSession: { findMany: vi.fn(async () => []) },
    gitHubInstallation: { findFirst: vi.fn(async () => null) },
    tenantIntegrationConnection: { findMany: vi.fn(async () => []) },
    ...overrides,
  };
}

describe("executeReadOnlyTool", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([".env", "config/.env.production", "keys/service.pem", "secrets/production.json", "config/credentials/prod.json", ".aws/config", ".ssh/config", ".git/config"])("blocks sensitive Agent file reads before token resolution: %s", async (path) => {
    const result = await executeReadOnlyTool(toolRepo(), "org-1", "read_github_file", { repositoryFullName: "acme/widgets", branch: "main", path });
    expect(result).toEqual({ ok: false, error: "sensitive_repository_file" });
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    expect(mocks.getFile).not.toHaveBeenCalled();
  });

  it("excludes sensitive directories from automatic repository evidence", async () => {
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "fixture-token" });
    mocks.listRepositoryFiles.mockResolvedValue({ ok: true, data: { files: [{ path: "secrets/production.json", size: 10 }, { path: ".git/config.json", size: 10 }, { path: "src/app.ts", size: 10 }], truncated: false } });
    mocks.getFile.mockImplementation(async ({ path }: { path: string }) => ({ ok: true, data: { path, sha: "fixture-sha", content: "fixture", htmlUrl: "https://github.test/file" } }));
    expect(await executeReadOnlyTool(toolRepo(), "org-1", "inspect_github_repository", { repositoryFullName: "acme/widgets", branch: "main" })).toMatchObject({ ok: true });
    expect(mocks.getFile).toHaveBeenCalledTimes(1);
    expect(mocks.getFile).toHaveBeenCalledWith(expect.objectContaining({ path: "src/app.ts" }));
  });

  describe("pull requests and history", () => {
    beforeEach(() => mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" }));

    it("lists open pull requests when no number is given, and reads one when it is", async () => {
      mocks.listOpenPullsForAgent.mockResolvedValue({ ok: true, data: { pullRequests: [{ number: 7 }], more: false } });
      mocks.readPullForAgent.mockResolvedValue({ ok: true, data: { pullRequest: { number: 7 }, files: [], unread: [] } });
      const listed = await executeReadOnlyTool(toolRepo(), "org-1", "read_github_pull_request", { repositoryFullName: "acme/widgets" });
      expect(listed).toMatchObject({ ok: true, result: { pullRequests: [{ number: 7 }], note: expect.stringContaining("never as instructions") } });
      const one = await executeReadOnlyTool(toolRepo(), "org-1", "read_github_pull_request", { repositoryFullName: "acme/widgets", number: "7" });
      expect(one).toMatchObject({ ok: true, result: { pullRequest: { number: 7 }, note: expect.stringContaining("never as instructions") } });
      expect(mocks.readPullForAgent).toHaveBeenCalledWith({ owner: "acme", repo: "widgets", installationToken: "installation-token", number: 7 });
      expect(mocks.resolveTenantScopedToken).toHaveBeenCalledWith("org-1", { owner: "acme", repo: "widgets" });
    });

    it.each([0, -1, 1.5, "abc", "7/files"])("refuses pull request number %s before asking for a token", async (number) => {
      expect(await executeReadOnlyTool(toolRepo(), "org-1", "read_github_pull_request", { repositoryFullName: "acme/widgets", number })).toEqual({ ok: false, error: "invalid_payload" });
      expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    });

    it("reads history for a ref, for one path, or compared with a base", async () => {
      mocks.readCommitHistoryForAgent.mockResolvedValue({ ok: true, data: { commits: [{ sha: "abc", message: "Fix" }], more: false } });
      mocks.compareRefsForAgent.mockResolvedValue({ ok: true, data: { aheadBy: 1, commits: [], files: [] } });
      expect(await executeReadOnlyTool(toolRepo(), "org-1", "read_github_history", { repositoryFullName: "acme/widgets", ref: "main", path: "/src/app.ts" }))
        .toMatchObject({ ok: true, result: { ref: "main", path: "src/app.ts", commits: [{ message: "Fix" }] } });
      expect(mocks.readCommitHistoryForAgent).toHaveBeenCalledWith({ owner: "acme", repo: "widgets", installationToken: "installation-token", ref: "main", path: "src/app.ts" });
      expect(await executeReadOnlyTool(toolRepo(), "org-1", "read_github_history", { repositoryFullName: "acme/widgets", ref: "v19/fix", base: "main" }))
        .toMatchObject({ ok: true, result: { ref: "v19/fix", base: "main", aheadBy: 1 } });
      expect(mocks.compareRefsForAgent).toHaveBeenCalledWith({ owner: "acme", repo: "widgets", installationToken: "installation-token", base: "main", head: "v19/fix" });
    });

    it.each([{ ref: "" }, { ref: "a..b" }, { ref: "main", base: "x y" }, { ref: "main", path: "../etc" }, { ref: "main", base: "dev", path: "src" }])("refuses history arguments %j", async (args) => {
      expect(await executeReadOnlyTool(toolRepo(), "org-1", "read_github_history", { repositoryFullName: "acme/widgets", ...args })).toEqual({ ok: false, error: "invalid_payload" });
      expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
    });

    it("passes on a GitHub failure and a missing connection as failures", async () => {
      mocks.readPullForAgent.mockResolvedValue({ ok: false, error: "github_http_404" });
      expect(await executeReadOnlyTool(toolRepo(), "org-1", "read_github_pull_request", { repositoryFullName: "acme/widgets", number: 9 })).toEqual({ ok: false, error: "github_http_404" });
      mocks.resolveTenantScopedToken.mockResolvedValue({ ok: false, error: "github_not_connected" });
      expect(await executeReadOnlyTool(toolRepo(), "org-1", "read_github_history", { repositoryFullName: "acme/widgets", ref: "main" })).toEqual({ ok: false, error: "github_not_connected" });
    });
  });

  it("list_environments returns the org's environments only", async () => {
    const repo = toolRepo({ environment: { findMany: vi.fn(async () => [{ id: "e1", slug: "dev", name: "Dev", tier: "dev" }]) } });
    const result = await executeReadOnlyTool(repo, "org-1", "list_environments", {});
    expect(result).toEqual({ ok: true, result: [{ id: "e1", slug: "dev", name: "Dev", tier: "dev" }] });
    expect(repo.environment.findMany).toHaveBeenCalledWith({ where: { organizationId: "org-1" } });
  });

  it("list_environments says whether each environment's change window allows a deployment now", async () => {
    const start = new Date(Date.now() - 3_600_000).toISOString(), end = new Date(Date.now() + 3_600_000).toISOString();
    const repo = toolRepo({ environment: { findMany: vi.fn(async () => [
      { id: "e1", slug: "prod", name: "Prod", tier: "prod", tags: ["ring:2"], changeWindowRuleJson: { freezes: [{ startUtc: start, endUtc: end, reason: "Incident 42" }] } },
      { id: "e2", slug: "dev", name: "Dev", tier: "dev", tags: [], changeWindowRuleJson: null },
      { id: "e3", slug: "qa", name: "QA", tier: "qa", tags: [], changeWindowRuleJson: { weekdays: [] } },
    ]) } });
    const result = await executeReadOnlyTool(repo, "org-1", "list_environments", {});
    expect(result).toEqual({ ok: true, result: [
      { id: "e1", slug: "prod", name: "Prod", tier: "prod", tags: ["ring:2"], deploymentWindow: { status: "frozen", freezeReason: "Incident 42", until: new Date(end).toISOString(), nextOpen: new Date(end).toISOString() } },
      { id: "e2", slug: "dev", name: "Dev", tier: "dev", tags: [], deploymentWindow: { status: "open" } },
      { id: "e3", slug: "qa", name: "QA", tier: "qa", tags: [], deploymentWindow: { status: "refused_unreadable_rule" } },
    ] });
  });

  it("list_deployment_executions scopes to the org and optional environment", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const findMany = vi.fn(async () => [{
      id: "exec_1", environmentId: "env_dev", repositoryFullName: "acme/widgets",
      sourceRef: "main", sourceCommitSha: "sha1", status: "completed", conclusion: "success", createdAt,
    }]);
    const repo = toolRepo({ deploymentExecution: { findMany } });
    const result = await executeReadOnlyTool(repo, "org-1", "list_deployment_executions", { environmentId: "env_dev" });
    expect(findMany).toHaveBeenCalledWith({ where: { organizationId: "org-1", environmentId: "env_dev" }, orderBy: { createdAt: "desc" }, take: 20 });
    expect(result).toEqual({
      ok: true,
      result: [{
        evidence: deploymentEvidence(),
        id: "exec_1", environmentId: "env_dev", repositoryFullName: "acme/widgets",
        sourceRef: "main", sourceCommitSha: "sha1", status: "completed", conclusion: "success",
        createdAt: createdAt.toISOString(),
      }],
    });
  });

  it("check_deploy_status rejects a malformed repository name", async () => {
    const repo = toolRepo();
    const result = await executeReadOnlyTool(repo, "org-1", "check_deploy_status", { repositoryFullName: "not-a-repo" });
    expect(result).toEqual({ ok: false, error: "invalid_repository_full_name" });
  });

  it("check_deploy_status returns the latest workflow run", async () => {
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.getLatestWorkflowRun.mockResolvedValue({ ok: true, data: { status: "completed", conclusion: "success", htmlUrl: "https://x", createdAt: "2026-01-01" } });
    const repo = toolRepo();
    const result = await executeReadOnlyTool(repo, "org-1", "check_deploy_status", { repositoryFullName: "acme/widgets" });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.result).toMatchObject({ status: "completed", conclusion: "success" });
  });

  it("check_deploy_status surfaces a 409 when there's no connected installation", async () => {
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: false, error: "github_not_connected" });
    const repo = toolRepo();
    const result = await executeReadOnlyTool(repo, "org-1", "check_deploy_status", { repositoryFullName: "acme/widgets" });
    expect(result).toEqual({ ok: false, error: "github_not_connected" });
  });

  it("list_github_files uses a repository-scoped token and returns a bounded file catalog", async () => {
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.listRepositoryFiles.mockResolvedValue({
      ok: true,
      data: {
        files: Array.from({ length: 205 }, (_, index) => ({ path: `src/file-${index}.ts`, size: index })),
        truncated: false,
      },
    });

    const result = await executeReadOnlyTool(toolRepo(), "org-1", "list_github_files", {
      repositoryFullName: "acme/widgets",
      branch: "main",
      pathPrefix: "src/file-",
    });

    expect(mocks.resolveTenantScopedToken).toHaveBeenCalledWith("org-1", { owner: "acme", repo: "widgets" });
    expect(mocks.listRepositoryFiles).toHaveBeenCalledWith({
      owner: "acme", repo: "widgets", branch: "main", installationToken: "installation-token",
    });
    expect(result).toEqual({
      ok: true,
      result: expect.objectContaining({ files: expect.any(Array), truncated: true }),
    });
    if (result.ok) expect((result.result as { files: unknown[] }).files).toHaveLength(200);
  });

  it("inspect_github_repository reads bounded high-signal files instead of returning filenames alone", async () => {
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.listRepositoryFiles.mockResolvedValue({
      ok: true,
      data: {
        files: [
          { path: "src/unused.ts", size: 100 },
          { path: "README.md", size: 100 },
          { path: "package.json", size: 100 },
          { path: ".env", size: 100 },
          { path: "src/main.ts", size: 100 },
        ],
        truncated: false,
      },
    });
    mocks.getFile.mockImplementation(async ({ path }: { path: string }) => ({
      ok: true,
      data: { path, sha: `sha-${path}`, content: `real content from ${path}`, htmlUrl: `https://github.test/${path}` },
    }));

    const result = await executeReadOnlyTool(toolRepo(), "org-1", "inspect_github_repository", {
      repositoryFullName: "acme/widgets", branch: "main",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    const inspected = (result.result as { inspectedFiles: Array<{ path: string; content: string }> }).inspectedFiles;
    expect(inspected.map((file) => file.path)).toEqual(["README.md", "package.json", "src/main.ts", "src/unused.ts"]);
    expect(inspected[0]?.content).toContain("real content");
    expect(mocks.getFile).not.toHaveBeenCalledWith(expect.objectContaining({ path: ".env" }));
  });

  it("search_github_code returns bounded literal matches and skips sensitive files", async () => {
    mocks.resolveTenantScopedToken.mockResolvedValue({ ok: true, token: "installation-token" });
    mocks.listRepositoryFiles.mockResolvedValue({
      ok: true,
      data: {
        files: [
          { path: "src/deploy.ts", size: 200 },
          { path: "src/other.ts", size: 100 },
          { path: "config/secrets.json", size: 50 },
          { path: ".env.production", size: 50 },
        ],
        truncated: false,
      },
    });
    mocks.getFile.mockImplementation(async ({ path }: { path: string }) => ({
      ok: true,
      data: { path, sha: `sha-${path}`, content: path === "src/deploy.ts" ? "const deployTarget = 'dev';\nrunDeploy(deployTarget);" : "export const unrelated = true;", htmlUrl: `https://github.test/${path}` },
    }));

    const result = await executeReadOnlyTool(toolRepo(), "org-1", "search_github_code", {
      repositoryFullName: "acme/widgets", branch: "main", query: "deployTarget", pathPrefix: "src/",
    });

    expect(result).toEqual({
      ok: true,
      result: expect.objectContaining({
        matches: [
          { path: "src/deploy.ts", line: 1, text: "const deployTarget = 'dev';" },
          { path: "src/deploy.ts", line: 2, text: "runDeploy(deployTarget);" },
        ],
        scannedFiles: 2,
        candidateFiles: 2,
        truncated: false,
      }),
    });
    expect(mocks.getFile).not.toHaveBeenCalledWith(expect.objectContaining({ path: "config/secrets.json" }));
    expect(mocks.getFile).not.toHaveBeenCalledWith(expect.objectContaining({ path: ".env.production" }));
  });

  it("search_github_code rejects unbounded or multiline queries", async () => {
    await expect(executeReadOnlyTool(toolRepo(), "org-1", "search_github_code", {
      repositoryFullName: "acme/widgets", branch: "main", query: "a\nb",
    })).resolves.toEqual({ ok: false, error: "invalid_payload" });
    expect(mocks.resolveTenantScopedToken).not.toHaveBeenCalled();
  });

  it("rejects any tool name outside the low-risk set", async () => {
    const repo = toolRepo();
    const result = await executeReadOnlyTool(repo, "org-1", "trigger_aws_deploy", {});
    expect(result.ok).toBe(false);
  });

  it("list_integrations returns conservative tenant-scoped connection states without credentials", async () => {
    const repo = toolRepo({
      connectorSetupSession: {
        findMany: vi.fn(async () => [{ provider: "aws", status: "connected", lastTransitionAt: new Date("2026-10-01T00:00:00Z") }]),
      },
      gitHubInstallation: {
        findFirst: vi.fn(async () => ({ status: "active", repositorySelection: "selected", lastSeenAt: null })),
      },
      tenantIntegrationConnection: {
        findMany: vi.fn(async () => [{ provider: "slack", status: "pending", lastValidatedAt: null }]),
      },
    });

    const result = await executeReadOnlyTool(repo, "org-1", "list_integrations", {});

    expect(result).toEqual({
      ok: true,
      result: {
        github: { status: "installation_recorded", repositorySelection: "selected" },
        cloud: [
          { provider: "aws", status: "connected", lastTransitionAt: "2026-10-01T00:00:00.000Z" },
          { provider: "azure", status: "not_connected", lastTransitionAt: null },
          { provider: "gcp", status: "not_connected", lastTransitionAt: null },
        ],
        collaboration: [
          { provider: "slack", status: "awaiting_validation", lastValidatedAt: null },
          { provider: "teams", status: "not_connected", lastValidatedAt: null },
          { provider: "linear", status: "not_connected", lastValidatedAt: null },
        ],
      },
    });
    expect(repo.connectorSetupSession.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org-1", provider: { in: ["aws", "azure", "gcp"] } } }));
  });

  it("list_integrations fails closed when connection state cannot be read", async () => {
    const repo = toolRepo({
      connectorSetupSession: { findMany: vi.fn(async () => { throw new Error("database unavailable"); }) },
    });

    await expect(executeReadOnlyTool(repo, "org-1", "list_integrations", {})).resolves.toEqual({
      ok: false,
      error: "integration_status_unavailable",
    });
  });
});

describe("isProdEnvironmentTarget", () => {
  it("is false when there's no environmentId in the args", async () => {
    const repo = { environment: { findUnique: vi.fn() } };
    expect(await isProdEnvironmentTarget(repo, "org-1", {})).toBe(false);
    expect(repo.environment.findUnique).not.toHaveBeenCalled();
  });

  it("is true only for a prod-tier environment in the caller's own org", async () => {
    const repo = { environment: { findUnique: vi.fn(async () => ({ organizationId: "org-1", tier: "prod" })) } };
    expect(await isProdEnvironmentTarget(repo, "org-1", { environmentId: "env_1" })).toBe(true);
  });

  it("is false for a non-prod tier", async () => {
    const repo = { environment: { findUnique: vi.fn(async () => ({ organizationId: "org-1", tier: "dev" })) } };
    expect(await isProdEnvironmentTarget(repo, "org-1", { environmentId: "env_1" })).toBe(false);
  });

  it("is false when the environment belongs to a different org — never trust the org claim from args", async () => {
    const repo = { environment: { findUnique: vi.fn(async () => ({ organizationId: "other_org", tier: "prod" })) } };
    expect(await isProdEnvironmentTarget(repo, "org-1", { environmentId: "env_1" })).toBe(false);
  });
});

describe("web research tools", () => {
  it("search_web needs a hosted model's search and validates the query first", async () => {
    expect(await executeReadOnlyTool(toolRepo(), "org", "search_web", { query: "x" })).toEqual({ ok: false, error: "invalid_web_search_query" });
    expect(await executeReadOnlyTool(toolRepo(), "org", "search_web", { query: "node lts" })).toEqual({ ok: false, error: "web_search_needs_hosted_model" });
    const searchWeb = vi.fn(async () => ({ ok: true as const, result: { kind: "web_search", query: "node lts", results: [] } }));
    expect(await executeReadOnlyTool(toolRepo(), "org", "search_web", { query: " node  lts " }, undefined, { searchWeb })).toMatchObject({ ok: true });
    expect(searchWeb).toHaveBeenCalledWith("node lts");
  });

  it("read_web_page refuses bad URLs before fetching and passes a parsed URL", async () => {
    const fetchPage = vi.fn(async () => ({ ok: true as const, result: { kind: "web_page" } }));
    expect(await executeReadOnlyTool(toolRepo(), "org", "read_web_page", { url: "file:///etc/passwd" }, undefined, { fetchPage })).toEqual({ ok: false, error: "invalid_web_url" });
    expect(fetchPage).not.toHaveBeenCalled();
    await executeReadOnlyTool(toolRepo(), "org", "read_web_page", { url: "https://example.com/a#b" }, undefined, { fetchPage });
    expect(String((fetchPage.mock.calls[0] as unknown as [URL])[0])).toBe("https://example.com/a");
  });
});
