// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  env: { slug: "production", tier: "prod", tags: ["github-deployments:mirror"] } as { slug: string; tier: string; tags: string[] } | null,
  record: vi.fn(async (_i: Record<string, unknown>): Promise<unknown> => ({ ok: true, data: { githubDeploymentId: 42 } })),
  audit: vi.fn(async () => true),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: vi.fn(async () => m.env) } } }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ recordGithubDeployment: m.record }));
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: vi.fn(async () => undefined) }));
vi.mock("../auditEventResponder", () => ({ appendAuditEvent: m.audit }));
import { githubDeploymentState, mirrorDeploymentToGithub } from "../githubDeploymentMirror";

const sha = "a".repeat(40);
const run = (conclusion: string | null, commit: string | null = sha) => mirrorDeploymentToGithub({ execution: { id: "x1", organizationId: "o", environmentId: "e", sourceCommitSha: commit, workflowUrl: "https://github.com/acme/api/actions/runs/9" }, conclusion, owner: "acme", repo: "api", installationToken: "t" });
beforeEach(() => { vi.clearAllMocks(); m.env = { slug: "production", tier: "prod", tags: ["github-deployments:mirror"] }; });

it("records the exact commit's outcome in GitHub Deployments and audits it", async () => {
  await run("success");
  expect(m.record).toHaveBeenCalledWith(expect.objectContaining({ commitSha: sha, environment: "production", production: true, state: "success", logUrl: "https://github.com/acme/api/actions/runs/9", v19DeploymentId: "x1" }));
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "release.github_deployment_mirrored", outcome: "ok" }));
});

it("does nothing unless the environment opts in or the commit is known", async () => {
  m.env = { slug: "production", tier: "prod", tags: [] };
  await run("success");
  m.env = { slug: "production", tier: "prod", tags: ["github-deployments:mirror"] };
  await run("success", null);
  expect(m.record).not.toHaveBeenCalled();
});

it("maps conclusions and audits a failed write", async () => {
  expect(githubDeploymentState("source_mismatch")).toBe("error");
  expect(githubDeploymentState("cancelled")).toBe("failure");
  m.record.mockResolvedValueOnce({ ok: false, error: "github_403" });
  await run("failure");
  expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ outcome: "error" }));
});
