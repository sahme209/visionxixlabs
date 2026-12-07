// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ envs: vi.fn(), retire: vi.fn(), find: vi.fn(), create: vi.fn(), audit: vi.fn(async () => true) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs }, deployApprovalRequest: { updateMany: m.retire, findFirst: m.find, create: m.create } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ requiredApprovalsFor: async () => 0, approverGroupFor: async () => null }));
import { ensureGithubMergeApprovalRequests, waitingOnlyForApproval } from "../githubMergeApprovalRequests";
import type { MergeCheckVerdict } from "@/lib/integrations/forgejo/mergeCheck";

const SHA = "a".repeat(40);
const pull = { number: 12, title: "Add steps", authorLogin: "sahme209", headSha: SHA, targetBranch: "main", open: true, draft: false };
const waiting: MergeCheckVerdict = { state: "pending", description: "Waiting for approval", reasons: ["approval_missing"], environments: ["V19 production"] };
const base = { organizationId: "org", repositoryId: "repo1", owner: "acme", name: "app", subject: "github:acme/app", pull, verdict: waiting, now: new Date("2026-12-06T12:00:00Z") };

beforeEach(() => {
  vi.clearAllMocks();
  m.envs.mockResolvedValue([{ id: "env1", name: "V19 production" }]);
  m.retire.mockResolvedValue({ count: 0 });
  m.find.mockResolvedValue(null);
  m.create.mockResolvedValue({ id: "req1" });
});

describe("waitingOnlyForApproval", () => {
  it("is true only when approval (and maybe running tests) is all that's missing", () => {
    expect(waitingOnlyForApproval(waiting)).toBe(true);
    expect(waitingOnlyForApproval({ ...waiting, reasons: ["approval_missing", "tests_pending"] })).toBe(true);
    expect(waitingOnlyForApproval({ ...waiting, reasons: ["approval_missing", "change_ticket_missing"] })).toBe(false);
    expect(waitingOnlyForApproval({ ...waiting, state: "failure", reasons: ["tests_failed"] })).toBe(false);
    expect(waitingOnlyForApproval({ ...waiting, environments: [] })).toBe(false);
  });
});

describe("ensureGithubMergeApprovalRequests", () => {
  it("doesn't ask again for a commit someone dismissed; a new push asks again", async () => {
    m.find.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "dismissed" });
    expect(await ensureGithubMergeApprovalRequests(base)).toEqual({ created: 0, retired: 0 });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.find.mock.calls[1]![0].where).toMatchObject({ status: "dismissed", commitSha: SHA });
  });

  it("asks once for this head commit on behalf of the pull request's author, never a V19 person", async () => {
    expect(await ensureGithubMergeApprovalRequests(base)).toEqual({ created: 1, retired: 0 });
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      environmentId: "env1", repositoryFullName: "github:acme/app", commitSha: SHA, kind: "merge", requiredApprovals: 1,
      requestedBy: "github:sahme209", reason: "Merge acme/app#12 into main: Add steps",
    }) }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "github.merge_approval_requested", actorUserId: null, detailJson: expect.objectContaining({ automatic: true, author: "sahme209" }) }));
  });

  it("doesn't ask twice for the same head", async () => {
    m.find.mockResolvedValue({ id: "existing" });
    expect(await ensureGithubMergeApprovalRequests(base)).toEqual({ created: 0, retired: 0 });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("retires the older head's pending request when a new commit is pushed", async () => {
    m.retire.mockResolvedValue({ count: 1 });
    expect(await ensureGithubMergeApprovalRequests(base)).toEqual({ created: 1, retired: 1 });
    expect(m.retire).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: "pending", kind: "merge", reason: { startsWith: "Merge acme/app#12 into " }, commitSha: { not: SHA } }),
      data: { status: "expired" },
    });
  });

  it("leaves drafts, closed pull requests and anything blocked for another reason alone", async () => {
    expect(await ensureGithubMergeApprovalRequests({ ...base, pull: { ...pull, draft: true } })).toEqual({ created: 0, retired: 0 });
    expect(await ensureGithubMergeApprovalRequests({ ...base, pull: { ...pull, open: false } })).toEqual({ created: 0, retired: 0 });
    expect(await ensureGithubMergeApprovalRequests({ ...base, verdict: { ...waiting, reasons: ["tests_pending"] } })).toEqual({ created: 0, retired: 0 });
    expect(await ensureGithubMergeApprovalRequests({ ...base, verdict: { ...waiting, state: "failure", reasons: ["changes_requested"] } })).toEqual({ created: 0, retired: 0 });
    expect(await ensureGithubMergeApprovalRequests({ ...base, pull: { ...pull, authorLogin: "bad login" } })).toEqual({ created: 0, retired: 0 });
    expect(m.envs).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });
});
