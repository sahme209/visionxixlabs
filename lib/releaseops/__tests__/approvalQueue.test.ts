// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const A = "a".repeat(40);
const B = "b".repeat(40);
const m = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), user: vi.fn(), users: vi.fn(), group: vi.fn(), audit: vi.fn(async () => true), token: vi.fn(), getPull: vi.fn(), contributors: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { deployApprovalRequest: { findMany: m.findMany, findFirst: m.findFirst, updateMany: m.updateMany }, user: { findUnique: m.user, findMany: m.users }, approverGroup: { findFirst: m.group } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token }));
vi.mock("@/lib/connectors/github/githubMergeCheckClient", () => ({ createGithubMergeCheckClient: () => ({ getPullRequest: m.getPull, listCommitContributors: m.contributors }) }));
import { describeQueue, dismissDeployApproval, mergeApprovalWouldNotCount, reconcileGithubMergeApprovals } from "../approvalQueue";

const row = (over: Record<string, unknown> = {}) => ({ id: "r1", environmentId: "prod", repositoryFullName: "github:acme/web", commitSha: A, reason: "Merge acme/web#12 into main: Fix login", ...over });
const pull = (over: Record<string, unknown> = {}) => ({ number: 12, title: "Fix login", htmlUrl: "https://github.com/acme/web/pull/12", authorLogin: "dana", targetBranch: "main", open: true, merged: false, headSha: A, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  m.token.mockResolvedValue({ ok: true, token: "t" });
  m.updateMany.mockResolvedValue({ count: 1 });
  m.contributors.mockResolvedValue({ complete: true, logins: [], emails: ["dana@acme.test"] });
});

describe("reconcileGithubMergeApprovals", () => {
  it("closes a request whose pull request was merged, with the reason, and audits it", async () => {
    m.findMany.mockResolvedValue([row()]);
    m.getPull.mockResolvedValue(pull({ open: false, merged: true }));
    await reconcileGithubMergeApprovals("org");
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "r1", organizationId: "org", status: "pending" }, data: { status: "closed", decidedNote: expect.stringContaining("#12 was merged") } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_approval.auto_closed" }));
  });

  it("closes the older commit's request after a new push, and keeps the current one", async () => {
    m.findMany.mockResolvedValue([row({ id: "new", commitSha: B }), row({ id: "old" })]);
    m.getPull.mockResolvedValue(pull({ headSha: B }));
    const pulls = await reconcileGithubMergeApprovals("org", { withWriters: true });
    expect(m.updateMany).toHaveBeenCalledTimes(1);
    expect(m.updateMany.mock.calls[0]![0].where.id).toBe("old");
    expect(m.getPull).toHaveBeenCalledTimes(1);
    expect(pulls.get("acme/web#12")).toMatchObject({ title: "Fix login", writers: ["dana@acme.test"] });
  });

  it("leaves requests alone when GitHub can't be read", async () => {
    m.findMany.mockResolvedValue([row()]);
    m.getPull.mockResolvedValue(null);
    await reconcileGithubMergeApprovals("org");
    m.token.mockResolvedValue({ ok: false, error: "github_not_connected" });
    await reconcileGithubMergeApprovals("org");
    m.getPull.mockRejectedValue(new Error("github_api_failed"));
    m.token.mockResolvedValue({ ok: true, token: "t" });
    await reconcileGithubMergeApprovals("org");
    expect(m.updateMany).not.toHaveBeenCalled();
  });
});

describe("describeQueue", () => {
  it("names who asked and flags a pull request the reader wrote", async () => {
    m.users.mockResolvedValue([{ id: "u1", name: "Dana", email: "dana@acme.test" }]);
    const pulls = new Map([["acme/web#12", { number: 12, title: "Fix login", url: "u", author: "dana", targetBranch: "main", open: true, merged: false, headSha: A, writers: ["dana@acme.test"] }]]);
    const facts = await describeQueue("org", [{ id: "r1", repositoryFullName: "github:acme/web", reason: "Merge acme/web#12 into main: Fix login", requestedBy: "github:dana" }, { id: "r2", repositoryFullName: "acme/web", reason: "Ship", requestedBy: "u1" }], pulls, "DANA@acme.test");
    expect(facts.get("r1")).toMatchObject({ requester: "dana on GitHub", automatic: true, wroteIt: true, pull: { number: 12 } });
    expect(facts.get("r2")).toEqual({ requester: "Dana", automatic: false });
  });
});

describe("dismissDeployApproval", () => {
  const base = { organizationId: "org", userId: "u2", roles: ["admin"], id: "r1" };
  it("needs a reason", async () => {
    expect(await dismissDeployApproval({ ...base, note: " " })).toMatchObject({ ok: false, error: "dismiss_reason_required" });
  });
  it("lets an owner or admin close a pending request, recorded and audited, never as an approval", async () => {
    m.findFirst.mockResolvedValue({ id: "r1", status: "pending", approverGroupId: null, requestedBy: "github:dana", environmentId: "prod", repositoryFullName: "github:acme/web", commitSha: A, kind: "merge" });
    expect(await dismissDeployApproval({ ...base, note: "Duplicate" })).toEqual({ ok: true, status: "dismissed" });
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "r1", organizationId: "org", status: "pending" }, data: { status: "dismissed", decidedNote: "Duplicate" } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "deploy_approval.dismissed", actorUserId: "u2" }));
  });
  it("refuses a member who may not decide it, and anything already decided", async () => {
    m.findFirst.mockResolvedValue({ id: "r1", status: "pending", approverGroupId: null, requestedBy: "u1", environmentId: "prod", repositoryFullName: "acme/web", commitSha: A, kind: "deploy" });
    expect(await dismissDeployApproval({ ...base, roles: ["member"], note: "nope" })).toMatchObject({ ok: false, error: "workspace_admin_required" });
    m.findFirst.mockResolvedValue({ id: "r1", status: "pending", approverGroupId: "g1", requestedBy: "u1", environmentId: "prod", repositoryFullName: "acme/web", commitSha: A, kind: "deploy" });
    m.group.mockResolvedValue({ memberUserIds: ["u9"] });
    expect(await dismissDeployApproval({ ...base, note: "nope" })).toMatchObject({ ok: false, error: "not_in_approver_group" });
    m.findFirst.mockResolvedValue({ id: "r1", status: "approved", approverGroupId: null, requestedBy: "u1", environmentId: "prod", repositoryFullName: "acme/web", commitSha: A, kind: "deploy" });
    expect(await dismissDeployApproval({ ...base, note: "late" })).toMatchObject({ ok: false, error: "request_not_pending" });
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("lets the person who asked withdraw their own request", async () => {
    m.findFirst.mockResolvedValue({ id: "r1", status: "pending", approverGroupId: null, requestedBy: "u3", environmentId: "prod", repositoryFullName: "acme/web", commitSha: A, kind: "deploy" });
    expect(await dismissDeployApproval({ ...base, userId: "u3", roles: ["member"], note: "Not needed" })).toEqual({ ok: true, status: "dismissed" });
  });
});

describe("mergeApprovalWouldNotCount (two-person rule)", () => {
  it("refuses, with the reason, an approval from someone whose email is on the pull request's commits", async () => {
    m.user.mockResolvedValue({ email: "Dana@acme.test" });
    expect(await mergeApprovalWouldNotCount("org", "u1", row())).toMatchObject({ error: "approver_wrote_change", message: expect.stringContaining("two-person rule") });
  });
  it("lets anyone else approve, and never blocks when GitHub can't be read or it isn't a GitHub pull request", async () => {
    m.user.mockResolvedValue({ email: "sam@acme.test" });
    expect(await mergeApprovalWouldNotCount("org", "u2", row())).toBeNull();
    m.user.mockResolvedValue({ email: "dana@acme.test" });
    m.contributors.mockRejectedValue(new Error("github_api_failed"));
    expect(await mergeApprovalWouldNotCount("org", "u1", row())).toBeNull();
    expect(await mergeApprovalWouldNotCount("org", "u1", row({ repositoryFullName: "forgejo:acme/web" }))).toBeNull();
  });
});
