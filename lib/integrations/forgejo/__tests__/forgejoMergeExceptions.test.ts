import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "e".repeat(40);
const REASON = "Exception for acme/api#7 into main [up-to-date]: Hotfix must ship before the nightly batch; rebasing pulls in untested work.";
const m = vi.hoisted(() => ({
  credential: vi.fn(async (): Promise<unknown> => ({ baseUrl: "https://code.example.com", token: "tok" })),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteUrl: "https://code.example.com/acme/api.git" }]),
  rules: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], requireUpToDate: true, allowExceptions: true }]),
  findMany: vi.fn(async (): Promise<unknown[]> => []),
  create: vi.fn(async (): Promise<unknown> => ({ id: "exc1", status: "pending" })),
  updateMany: vi.fn(async () => ({ count: 1 })),
  envs: vi.fn(async (): Promise<unknown[]> => [{ id: "env-prod", name: "Production" }]),
  group: vi.fn(async (): Promise<string | null> => null),
  membership: vi.fn(async () => ({ accepted: ["dev", "a1", "a2"], ownersAndAdmins: ["a1", "a2"] })),
  groupMembers: vi.fn(async (): Promise<string[] | null> => null),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: m.repos, findFirst: vi.fn(async () => ({ id: "repo1" })) },
  deployApprovalRequest: { findMany: m.findMany, create: m.create, updateMany: m.updateMany },
  environment: { findMany: m.envs },
  user: { findUnique: vi.fn(async () => ({ email: "a1@acme.test" })), findMany: vi.fn(async () => []) },
} }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: m.credential }));
vi.mock("../forgejoMergeCheckRun", () => ({ loadMergeRules: m.rules }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ approvalsOf: (raw: unknown) => (Array.isArray(raw) ? raw : []), approverGroupFor: m.group }));
vi.mock("@/lib/releaseops/approverGroupStore", () => ({ readMembership: m.membership, readGroupMembers: m.groupMembers }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { markExceptionsUsed, requestMergeException, v19ExceptionsFor } from "../forgejoMergeExceptions";

const pullJson = (state = "open", sha = HEAD) => ({ number: 7, title: "Fix", body: null, html_url: "https://code.example.com/acme/api/pulls/7", user: { login: "dana", email: "dana@acme.test" }, state, head: { sha }, base: { ref: "main" }, labels: [] });
const fetchWith = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
const ask = (overrides: Record<string, unknown> = {}) => requestMergeException({ organizationId: "o", userId: "dev", repository: "acme/api", number: 7, headSha: HEAD, rules: ["up-to-date"], reason: "Hotfix must ship before the nightly batch; rebasing pulls in untested work.", fetchImpl: fetchWith(pullJson()), ...overrides });

beforeEach(() => { vi.clearAllMocks(); });

describe("requestMergeException", () => {
  it("asks each enforcing environment once, for the head commit, for 24 hours, and audits it on the repository", async () => {
    expect(await ask()).toEqual({ ok: true, requests: [{ id: "exc1", environment: "Production", status: "pending", created: true }] });
    const data = (m.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ repositoryFullName: "forgejo:acme/api", commitSha: HEAD, kind: "exception", requiredApprovals: 1, requestedBy: "dev", environmentId: "env-prod", reason: REASON });
    expect((data.expiresAt as Date).getTime() - Date.now()).toBeGreaterThan(23.9 * 3_600_000);
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.merge_exception_requested", subjectKind: "repository", subjectId: "repo1", detailJson: expect.objectContaining({ number: 7, rules: ["up-to-date"] }) }));
  });

  it("reuses an open request for the same rules", async () => {
    m.findMany.mockResolvedValueOnce([{ id: "old", status: "pending", reason: REASON }]);
    expect(await ask()).toEqual({ ok: true, requests: [{ id: "old", environment: "Production", status: "pending", created: false }] });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("refuses bad input, a moved head, a closed pull request and environments that don't allow exceptions", async () => {
    expect(await ask({ rules: ["approvals"] })).toEqual({ ok: false, error: "invalid_rules" });
    expect(await ask({ reason: "too short" })).toEqual({ ok: false, error: "reason_required" });
    expect(await ask({ fetchImpl: fetchWith(pullJson("open", "f".repeat(40))) })).toEqual({ ok: false, error: "head_changed" });
    expect(await ask({ fetchImpl: fetchWith(pullJson("closed")) })).toEqual({ ok: false, error: "pull_request_closed" });
    m.rules.mockResolvedValueOnce([{ branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], requireUpToDate: true }]);
    expect(await ask()).toEqual({ ok: false, error: "exceptions_not_allowed", detail: ["Production"] });
    expect(await ask({ rules: ["files"] })).toEqual({ ok: false, error: "rule_not_enforced", detail: ["files"] });
    expect(m.create).not.toHaveBeenCalled();
  });
});

describe("v19ExceptionsFor", () => {
  const pull = { number: 7, headSha: HEAD, authorEmail: "dana@acme.test", contributorEmails: ["bo@acme.test"] };
  const row = (approvals: unknown[], extra: Record<string, unknown> = {}) => ({ environmentId: "env-prod", requestedBy: "dev", approverGroupId: null, requiredApprovals: 1, reason: REASON, approvals, ...extra });

  it("counts an approval from a current owner or admin who wrote none of the change", async () => {
    m.findMany.mockResolvedValueOnce([row([{ userId: "a1", email: "a1@acme.test" }])]);
    expect(await v19ExceptionsFor("o", "acme", "api", pull)).toEqual({ Production: ["up-to-date"] });
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ repositoryFullName: "forgejo:acme/api", commitSha: HEAD, kind: "exception", status: "approved" }) }));
  });

  it("ignores approvals by a writer, the requester, someone no longer allowed, or for another pull request", async () => {
    m.findMany.mockResolvedValueOnce([row([{ userId: "a1", email: "BO@acme.test" }])]);
    expect(await v19ExceptionsFor("o", "acme", "api", pull)).toEqual({});
    m.findMany.mockResolvedValueOnce([row([{ userId: "dev" }])]);
    expect(await v19ExceptionsFor("o", "acme", "api", pull)).toEqual({});
    m.findMany.mockResolvedValueOnce([row([{ userId: "gone" }])]);
    expect(await v19ExceptionsFor("o", "acme", "api", pull)).toEqual({});
    m.findMany.mockResolvedValueOnce([row([{ userId: "a1" }], { reason: REASON.replace("#7", "#8") })]);
    expect(await v19ExceptionsFor("o", "acme", "api", pull)).toEqual({});
  });

  it("ignores an exception decided under an approver rule that has since changed", async () => {
    m.findMany.mockResolvedValueOnce([row([{ userId: "a1" }])]);
    m.group.mockResolvedValueOnce("cab");
    expect(await v19ExceptionsFor("o", "acme", "api", pull)).toEqual({});
  });

  it("marks approved exceptions used after a merge", async () => {
    await markExceptionsUsed("o", "acme", "api", HEAD);
    expect(m.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ kind: "exception", status: "approved", commitSha: HEAD }), data: expect.objectContaining({ status: "used" }) }));
  });
});
