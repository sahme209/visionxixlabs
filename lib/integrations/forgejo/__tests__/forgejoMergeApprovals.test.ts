import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "d".repeat(40);
const m = vi.hoisted(() => ({
  credential: vi.fn(async (): Promise<unknown> => ({ baseUrl: "https://code.example.com", token: "tok" })),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteUrl: "https://code.example.com/acme/api.git" }]),
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", environmentId: "env-prod", environment: { name: "Production" } }]),
  requests: vi.fn(async (): Promise<unknown[]> => []),
  existing: vi.fn(async (): Promise<unknown> => null),
  create: vi.fn(async (): Promise<unknown> => ({ id: "req1", status: "pending" })),
  envs: vi.fn(async (): Promise<unknown[]> => [{ name: "Production" }]),
  group: vi.fn(async (): Promise<string | null> => null),
  level: vi.fn(async (): Promise<number> => 0),
  membership: vi.fn(async () => ({ accepted: ["dev", "a1", "a2"], ownersAndAdmins: ["a1", "a2"] })),
  groupMembers: vi.fn(async (): Promise<string[] | null> => null),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: m.repos },
  branchEnvironmentPolicy: { findMany: m.policies },
  deployApprovalRequest: { findMany: m.requests, findFirst: m.existing, create: m.create },
  environment: { findMany: m.envs },
} }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: m.credential }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({
  approvalsOf: (raw: unknown) => (Array.isArray(raw) ? raw : []),
  approverGroupFor: m.group,
  requiredApprovalsFor: m.level,
}));
vi.mock("@/lib/releaseops/approverGroupStore", () => ({ readMembership: m.membership, readGroupMembers: m.groupMembers }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { requestForgejoMergeApproval, v19ApprovedEnvironmentsFor } from "../forgejoMergeApprovals";

const pullJson = (state = "open") => ({ number: 7, title: "Fix", body: null, html_url: "https://code.example.com/acme/api/pulls/7", user: { login: "dana", email: "dana@acme.test" }, state, head: { sha: HEAD }, base: { ref: "main" }, labels: [] });
const fetchWith = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

beforeEach(() => { vi.clearAllMocks(); });

describe("requestForgejoMergeApproval", () => {
  it("asks once per environment the target branch feeds, for the head commit, needing at least one approver", async () => {
    const r = await requestForgejoMergeApproval({ organizationId: "o", userId: "dev", repository: "acme/api", number: 7, fetchImpl: fetchWith(pullJson()) });
    expect(r).toEqual({ ok: true, requests: [{ id: "req1", environment: "Production", status: "pending", created: true }] });
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ repositoryFullName: "forgejo:acme/api", commitSha: HEAD, kind: "merge", requiredApprovals: 1, requestedBy: "dev", environmentId: "env-prod" }) }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.merge_approval_requested" }));
  });

  it("reuses an open request for the same commit", async () => {
    m.existing.mockResolvedValueOnce({ id: "old", status: "approved" });
    const r = await requestForgejoMergeApproval({ organizationId: "o", userId: "dev", repository: "acme/api", number: 7, fetchImpl: fetchWith(pullJson()) });
    expect(r).toEqual({ ok: true, requests: [{ id: "old", environment: "Production", status: "approved", created: false }] });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("refuses closed pull requests, unregistered repositories and branches no rule covers", async () => {
    expect(await requestForgejoMergeApproval({ organizationId: "o", userId: "dev", repository: "acme/api", number: 7, fetchImpl: fetchWith(pullJson("closed")) })).toEqual({ ok: false, error: "pull_request_closed" });
    m.repos.mockResolvedValueOnce([{ id: "x", remoteUrl: "https://other.example.com/acme/api.git" }]);
    expect(await requestForgejoMergeApproval({ organizationId: "o", userId: "dev", repository: "acme/api", number: 7, fetchImpl: fetchWith(pullJson()) })).toEqual({ ok: false, error: "repository_not_registered" });
    m.policies.mockResolvedValueOnce([{ branchPattern: "release/*", environmentId: "e", environment: { name: "Prod" } }]);
    expect(await requestForgejoMergeApproval({ organizationId: "o", userId: "dev", repository: "acme/api", number: 7, fetchImpl: fetchWith(pullJson()) })).toEqual({ ok: false, error: "no_rule_applies" });
  });
});

describe("v19ApprovedEnvironmentsFor", () => {
  const pull = { headSha: HEAD, authorEmail: "Dana@acme.test" };
  const row = (approvals: unknown[], extra: Record<string, unknown> = {}) => ({ environmentId: "env-prod", requestedBy: "dev", approverGroupId: null, approvals, ...extra });

  it("counts an approval from a current owner or admin", async () => {
    m.requests.mockResolvedValueOnce([row([{ userId: "a1", email: "a1@acme.test" }])]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", pull)).toEqual(["Production"]);
    expect(m.requests).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ repositoryFullName: "forgejo:acme/api", commitSha: HEAD, kind: "merge", status: "approved" }) }));
  });

  it("ignores an approval by the pull request's author, by someone no longer allowed, or below the current rule", async () => {
    m.requests.mockResolvedValueOnce([row([{ userId: "a1", email: "dana@acme.test" }])]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", pull)).toEqual([]);
    m.requests.mockResolvedValueOnce([row([{ userId: "gone" }])]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", pull)).toEqual([]);
    m.level.mockResolvedValueOnce(2);
    m.requests.mockResolvedValueOnce([row([{ userId: "a1" }])]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", pull)).toEqual([]);
    m.group.mockResolvedValueOnce("cab");
    m.requests.mockResolvedValueOnce([row([{ userId: "a1" }])]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", pull)).toEqual([]);
  });

  it("ignores an approval from anyone whose email is on a commit in the pull request", async () => {
    m.requests.mockResolvedValueOnce([row([{ userId: "a1", email: "A1@acme.test" }])]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", { ...pull, contributorEmails: ["a1@acme.test"] })).toEqual([]);
    m.requests.mockResolvedValueOnce([row([{ userId: "a1", email: "a1@acme.test" }])]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", { ...pull, contributorEmails: ["lee@acme.test"] })).toEqual(["Production"]);
  });
});

describe("merge approval count (merge:approvals:<n>)", () => {
  it("asks for at least the environment's merge approval count", async () => {
    m.policies.mockResolvedValueOnce([{ branchPattern: "main", environmentId: "env-prod", environment: { name: "Production", tags: ["merge:approvals:3"] } }]);
    await requestForgejoMergeApproval({ organizationId: "o", userId: "dev", repository: "acme/api", number: 7, fetchImpl: fetchWith(pullJson()) });
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ requiredApprovals: 3 }) }));
  });

  it("counts a V19 approval only once it has that many approvers", async () => {
    const pull = { headSha: HEAD, authorEmail: "dana@acme.test" };
    const row = (approvals: unknown[]) => ({ environmentId: "env-prod", requestedBy: "dev", approverGroupId: null, approvals });
    m.requests.mockResolvedValueOnce([row([{ userId: "a1" }])]);
    m.envs.mockResolvedValueOnce([{ id: "env-prod", tags: ["merge:approvals:2"] }]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", pull)).toEqual([]);
    m.requests.mockResolvedValueOnce([row([{ userId: "a1" }, { userId: "a2" }])]);
    m.envs.mockResolvedValueOnce([{ id: "env-prod", tags: ["merge:approvals:2"] }]);
    expect(await v19ApprovedEnvironmentsFor("o", "acme", "api", pull)).toEqual(["Production"]);
  });
});
