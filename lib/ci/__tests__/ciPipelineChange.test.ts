import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  repoFindFirst: vi.fn(), token: vi.fn(), audit: vi.fn(), enrolled: vi.fn(),
  defaultBranch: vi.fn(), ref: vi.fn(), getFile: vi.fn(), createBranch: vi.fn(), commitFile: vi.fn(), createPr: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findFirst: m.repoFindFirst, findMany: vi.fn() } } }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: m.enrolled }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({
  getRepositoryDefaultBranch: m.defaultBranch, resolveGitReference: m.ref, getFile: m.getFile,
  createBranch: m.createBranch, commitFile: m.commitFile, createPullRequest: m.createPr,
}));

import { proposePipelineChange, readRepoPipeline } from "../ciPipelineChange";

const base = "a".repeat(40);
const fileSha = "b".repeat(40);
const current = JSON.stringify({ image: "node:24-bookworm", steps: [{ name: "Tests", run: "npm test" }] });
const draft = { image: "node:24-bookworm", steps: [{ name: "Tests", run: "npm test" }, { name: "Lint", run: "npm run lint" }] };
const input = { organizationId: "org", userId: "u1", actorLabel: "sam@example.test", owner: "acme", name: "web", draft, expectedFileSha: fileSha as string | null, viaAgent: true, now: new Date("2026-12-06T09:41:00Z") };

beforeEach(() => {
  vi.resetAllMocks();
  m.repoFindFirst.mockResolvedValue({ id: "repo1" });
  m.token.mockResolvedValue({ ok: true, token: "t" });
  m.enrolled.mockResolvedValue(undefined);
  m.audit.mockResolvedValue(undefined);
  m.defaultBranch.mockResolvedValue({ ok: true, data: "main" });
  m.ref.mockResolvedValue({ ok: true, data: { kind: "branch", ref: "main", commitSha: base } });
  m.getFile.mockResolvedValue({ ok: true, data: { path: ".v19/ci.json", sha: fileSha, content: current, htmlUrl: "" } });
  m.createBranch.mockResolvedValue({ ok: true, data: { ref: "refs/heads/v19/test-steps-20261206-0941", sha: base } });
  m.commitFile.mockResolvedValue({ ok: true, data: { sha: "c".repeat(40), htmlUrl: "" } });
  m.createPr.mockResolvedValue({ ok: true, data: { number: 42, htmlUrl: "https://github.com/acme/web/pull/42" } });
});

describe("readRepoPipeline", () => {
  it("reads the file at the default branch's exact commit", async () => {
    const r = await readRepoPipeline("org", "acme", "web");
    expect(r.ok && r.data).toMatchObject({ repository: "acme/web", defaultBranch: "main", baseSha: base, fileSha, invalid: null });
    expect(m.getFile).toHaveBeenCalledWith(expect.objectContaining({ branch: base, path: ".v19/ci.json" }));
  });

  it("reports a missing file as no steps yet, and an invalid one without failing", async () => {
    m.getFile.mockResolvedValueOnce({ ok: false, error: "github_404: Not Found" });
    expect(await readRepoPipeline("org", "acme", "web")).toMatchObject({ ok: true, data: { fileSha: null, pipeline: null } });
    m.getFile.mockResolvedValueOnce({ ok: true, data: { path: ".v19/ci.json", sha: fileSha, content: "{", htmlUrl: "" } });
    expect(await readRepoPipeline("org", "acme", "web")).toMatchObject({ ok: true, data: { pipeline: null, invalid: "pipeline_not_json" } });
  });

  it("refuses a repository that isn't in the workspace", async () => {
    m.repoFindFirst.mockResolvedValueOnce(null);
    expect(await readRepoPipeline("org", "acme", "web")).toEqual({ ok: false, error: "repository_not_registered" });
    expect(m.token).not.toHaveBeenCalled();
  });
});

describe("proposePipelineChange", () => {
  it("opens a pull request from a v19/ branch at the read commit, never touching main, and audits it", async () => {
    const r = await proposePipelineChange(input);
    expect(r).toEqual({ ok: true, number: 42, url: "https://github.com/acme/web/pull/42", branch: "v19/test-steps-20261206-0941", changes: ['Adds step "Lint": npm run lint'] });
    expect(m.createBranch).toHaveBeenCalledWith(expect.objectContaining({ baseBranch: "main", newBranchName: "v19/test-steps-20261206-0941", expectedBaseSha: base }));
    const commit = m.commitFile.mock.calls[0]![0];
    expect(commit).toMatchObject({ branch: "v19/test-steps-20261206-0941", path: ".v19/ci.json", expectedSha: fileSha });
    expect(JSON.parse(commit.content).steps).toHaveLength(2);
    expect(m.createPr).toHaveBeenCalledWith(expect.objectContaining({ head: "v19/test-steps-20261206-0941", base: "main" }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "ci.pipeline_change_proposed", subjectId: "repo1", actorUserId: "u1", detailJson: expect.objectContaining({ number: 42, viaAgent: true }) }));
  });

  it("writes nothing when the file moved since the editor read it, or nothing changed", async () => {
    expect(await proposePipelineChange({ ...input, expectedFileSha: "d".repeat(40) })).toEqual({ ok: false, error: "pipeline_changed_since_read" });
    expect(await proposePipelineChange({ ...input, draft: { steps: [{ name: "Tests", run: "npm test" }] } })).toEqual({ ok: false, error: "pipeline_unchanged" });
    expect(m.createBranch).not.toHaveBeenCalled();
  });

  it("refuses an invalid pipeline before any GitHub call", async () => {
    expect(await proposePipelineChange({ ...input, draft: { steps: [] } })).toEqual({ ok: false, error: "pipeline_no_steps" });
    expect(m.defaultBranch).not.toHaveBeenCalled();
  });

  it("stops when Governance forbids writes", async () => {
    m.enrolled.mockRejectedValueOnce(new Error("enrolled"));
    expect(await proposePipelineChange(input)).toEqual({ ok: false, error: "governance_enrolled" });
    expect(m.createBranch).not.toHaveBeenCalled();
  });

  it("reports an unconfirmed write as unknown so the person checks before retrying", async () => {
    m.createPr.mockResolvedValueOnce({ ok: false, error: "action_outcome_unknown" });
    expect(await proposePipelineChange(input)).toEqual({ ok: false, error: "action_outcome_unknown" });
  });
});
