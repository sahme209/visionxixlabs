// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ check: vi.fn(), merge: vi.fn(), audit: vi.fn(async () => true), repo: vi.fn(), policies: vi.fn(), findRequest: vi.fn(), createRequest: vi.fn(), getPull: vi.fn(), repos: vi.fn(), jobs: vi.fn(), listPulls: vi.fn(), statuses: vi.fn(), looks: vi.fn(async () => new Map()) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findFirst: m.repo, findMany: m.repos }, ciJob: { findMany: m.jobs }, branchEnvironmentPolicy: { findMany: m.policies }, deployApprovalRequest: { findFirst: m.findRequest, create: m.createRequest } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ requiredApprovalsFor: async () => 0, approverGroupFor: async () => null }));
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: async () => undefined }));
vi.mock("../resolveTenantScopedToken", () => ({ resolveTenantScopedToken: async () => ({ ok: true, token: "t" }) }));
vi.mock("@/lib/preview/previewStore", () => ({ listPreviewVisitsForPulls: m.looks }));
vi.mock("../githubWriteClient", () => ({ mergePullRequest: m.merge }));
vi.mock("../githubMergeCheckClient", () => ({ createGithubMergeCheckClient: () => ({ getPullRequest: m.getPull, listOpenPullRequests: m.listPulls, readStatuses: m.statuses }) }));
vi.mock("../githubMergeCheckRun", () => ({ checkGithubPullRequest: m.check, githubMergeSubject: (o: string, n: string) => `github:${o}/${n}` }));
import { listGithubPullsForV19, mergeGithubPullFromV19, requestGithubMergeApproval } from "../githubPullActions";

const SHA = "b".repeat(40);
const pull = { number: 7, title: "Fix", open: true, draft: false, headSha: SHA, targetBranch: "main", headRepository: "acme/app" };
const passing = { ok: true, check: { pull, verdict: { state: "success", description: "ok", reasons: [], environments: ["production"], approvedIn: "v19" } } };
const input = { organizationId: "org", userId: "u1", owner: "acme", name: "app", number: 7, style: "squash" as const, headSha: SHA };

beforeEach(() => {
  vi.clearAllMocks();
  m.check.mockResolvedValue(passing);
  m.merge.mockResolvedValue({ ok: true, data: { sha: "c".repeat(40) } });
  m.repo.mockResolvedValue({ id: "repo1" });
});

describe("mergeGithubPullFromV19", () => {
  it("merges the exact head commit once V19's merge check passes, and audits it", async () => {
    expect(await mergeGithubPullFromV19(input)).toEqual({ ok: true, mergeCommitSha: "c".repeat(40), environments: ["production"] });
    expect(m.merge).toHaveBeenCalledWith(expect.objectContaining({ owner: "acme", repo: "app", pullRequestNumber: 7, expectedHeadSha: SHA, method: "squash" }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "github.pull_merged", actorUserId: "u1" }));
  });

  it("refuses while the merge check isn't passing, without touching GitHub", async () => {
    m.check.mockResolvedValue({ ok: true, check: { pull, verdict: { state: "pending", description: "", reasons: ["approval_missing"], environments: ["production"] } } });
    expect(await mergeGithubPullFromV19(input)).toEqual({ ok: false, error: "merge_check_not_passing", reasons: ["approval_missing"] });
    expect(m.merge).not.toHaveBeenCalled();
  });

  it("refuses a head that moved since the reviewer looked, a draft and a closed pull request", async () => {
    expect((await mergeGithubPullFromV19({ ...input, headSha: "d".repeat(40) })).ok).toBe(false);
    m.check.mockResolvedValue({ ...passing, check: { ...passing.check, pull: { ...pull, draft: true } } });
    expect(await mergeGithubPullFromV19(input)).toMatchObject({ error: "pull_request_is_draft" });
    m.check.mockResolvedValue({ ...passing, check: { ...passing.check, pull: { ...pull, open: false } } });
    expect(await mergeGithubPullFromV19(input)).toMatchObject({ error: "pull_request_closed" });
    expect(m.merge).not.toHaveBeenCalled();
  });

  it("reports GitHub's own refusal and an unknown outcome honestly", async () => {
    m.merge.mockResolvedValueOnce({ ok: false, error: "github_405: Required status check is expected" });
    expect(await mergeGithubPullFromV19(input)).toMatchObject({ ok: false, error: "merge_refused", detail: expect.stringContaining("405") });
    m.merge.mockResolvedValueOnce({ ok: false, error: "action_outcome_unknown" });
    expect(await mergeGithubPullFromV19(input)).toEqual({ ok: false, error: "action_outcome_unknown" });
  });
});

describe("requestGithubMergeApproval", () => {
  it("asks once per environment the target branch feeds, for this head commit, needing at least one approver", async () => {
    m.getPull.mockResolvedValue(pull);
    m.policies.mockResolvedValue([{ branchPattern: "main", environmentId: "env-prod", environment: { name: "production" } }, { branchPattern: "release/*", environmentId: "env-rel", environment: { name: "release" } }]);
    m.findRequest.mockResolvedValue(null);
    m.createRequest.mockResolvedValue({ id: "req1", status: "pending" });
    expect(await requestGithubMergeApproval({ organizationId: "org", userId: "u1", owner: "acme", name: "app", number: 7 })).toEqual({ ok: true, requests: [{ id: "req1", environment: "production", status: "pending", created: true }] });
    expect(m.createRequest).toHaveBeenCalledWith({ data: expect.objectContaining({ repositoryFullName: "github:acme/app", commitSha: SHA, kind: "merge", requiredApprovals: 1, environmentId: "env-prod" }), select: expect.anything() });
  });

  it("says when no deploy rule covers the target branch", async () => {
    m.getPull.mockResolvedValue({ ...pull, targetBranch: "experiment" });
    m.policies.mockResolvedValue([{ branchPattern: "main", environmentId: "env-prod", environment: { name: "production" } }]);
    expect(await requestGithubMergeApproval({ organizationId: "org", userId: "u1", owner: "acme", name: "app", number: 7 })).toEqual({ ok: false, error: "no_rule_applies" });
  });
});

describe("listGithubPullsForV19", () => {
  it("adds V19 Runner's test state for each head commit in one read, null when untested", async () => {
    m.repos.mockResolvedValue([{ remoteOwner: "Acme", remoteName: "web" }]);
    m.listPulls.mockResolvedValue([{ number: 7, title: "A", authorLogin: "dana", targetBranch: "main", headSha: "a".repeat(40), draft: false }, { number: 8, title: "B", authorLogin: "sam", targetBranch: "main", headSha: "b".repeat(40), draft: false }]);
    m.statuses.mockResolvedValue([{ context: "v19/merge-check", state: "pending" }]);
    m.jobs.mockResolvedValue([{ owner: "acme", name: "web", commitSha: "a".repeat(40), status: "failed" }]);
    const { repositories } = await listGithubPullsForV19("org");
    expect(repositories[0]!.pulls.map((pull) => [pull.number, pull.tests, pull.mergeCheck])).toEqual([[7, "failed", "pending"], [8, null, "pending"]]);
    expect(m.jobs).toHaveBeenCalledTimes(1);
    expect(m.jobs.mock.calls[0]![0].where).toEqual({ organizationId: "org", commitSha: { in: ["a".repeat(40), "b".repeat(40)] } });
  });

  it("says who has seen each change running, as the viewer reads it, and nothing where nobody looked", async () => {
    m.repos.mockResolvedValue([{ remoteOwner: "Acme", remoteName: "Web" }]);
    m.listPulls.mockResolvedValue([{ number: 7, title: "A", authorLogin: "dana", targetBranch: "main", headSha: "a".repeat(40), draft: false }, { number: 8, title: "B", authorLogin: "sam", targetBranch: "main", headSha: "b".repeat(40), draft: false }, { number: 9, title: "C", authorLogin: "lee", targetBranch: "main", headSha: "c".repeat(40), draft: false }]);
    m.statuses.mockResolvedValue([]);
    m.jobs.mockResolvedValue([]);
    const look = (over: Record<string, unknown>) => ({ id: "v", actor: "person", byName: "Dana", byYou: false, host: "pr.acme.com", commitSha: "a".repeat(40), match: "same", buildChanged: false, startedAt: new Date(Date.now() - 5 * 60_000).toISOString(), seconds: 60, ...over });
    m.looks.mockResolvedValue(new Map([
      ["acme/web#7", [look({ byYou: true })]],
      ["acme/web#8", [look({ commitSha: "e".repeat(40) })]],
    ]));
    const { repositories } = await listGithubPullsForV19("org", { viewerId: "u1" });
    expect(m.looks).toHaveBeenCalledWith("org", [{ repository: "Acme/Web", number: 7, headSha: "a".repeat(40) }, { repository: "Acme/Web", number: 8, headSha: "b".repeat(40) }, { repository: "Acme/Web", number: 9, headSha: "c".repeat(40) }], "u1");
    const [seen, earlier, none] = repositories[0]!.pulls.map((pull) => pull.look);
    expect(seen).toEqual({ state: "seen", line: expect.stringMatching(/^You saw this commit running, \d+ min ago\.$/) });
    expect(earlier).toMatchObject({ state: "earlier", line: expect.stringMatching(/^Only seen at an earlier commit, by Dana, \d+ min ago\.$/) });
    expect(none).toBeNull();
  });

  it("still lists pull requests when the looks can't be read", async () => {
    m.repos.mockResolvedValue([{ remoteOwner: "acme", remoteName: "web" }]);
    m.listPulls.mockResolvedValue([{ number: 7, title: "A", authorLogin: "dana", targetBranch: "main", headSha: "a".repeat(40), draft: false }]);
    m.statuses.mockResolvedValue([]);
    m.jobs.mockResolvedValue([]);
    m.looks.mockRejectedValue(new Error("db"));
    const { repositories } = await listGithubPullsForV19("org");
    expect(repositories[0]!.pulls[0]!.look).toBeNull();
  });

  it("still lists pull requests when the test read fails", async () => {
    m.repos.mockResolvedValue([{ remoteOwner: "acme", remoteName: "web" }]);
    m.listPulls.mockResolvedValue([{ number: 7, title: "A", authorLogin: "dana", targetBranch: "main", headSha: "a".repeat(40), draft: false }]);
    m.statuses.mockResolvedValue([]);
    m.jobs.mockRejectedValue(new Error("db"));
    const { repositories } = await listGithubPullsForV19("org");
    expect(repositories[0]!.pulls[0]!.tests).toBeNull();
  });
});
