import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  env: vi.fn(async (): Promise<unknown> => ({ id: "env-prod", name: "Production", tags: ["prod", "merge:conversations-resolved"] })),
  update: vi.fn(async () => ({})),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteOwner: "acme", remoteName: "api" }]),
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", repositoryId: "repo1", environment: { id: "env-prod", name: "Production", tags: ["merge:approvals:2"] } }]),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: m.env, update: m.update },
  repository: { findMany: m.repos },
  branchEnvironmentPolicy: { findMany: m.policies },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { listCommitRules, setCommitRules } from "../commitRulesServer";

beforeEach(() => { vi.clearAllMocks(); });

describe("commit rules settings", () => {
  it("lists each environment V19 Code repositories deploy to, with its rules", async () => {
    expect(await listCommitRules("o")).toEqual([{ environmentId: "env-prod", environment: "Production", settings: { approvals: 2, message: null, domains: [] }, branches: ["acme/api: main"] }]);
  });

  it("saves the rules as tags, keeps other tags, and audits before and after", async () => {
    const settings = { approvals: 2, message: "ticket" as const, domains: ["example.com"] };
    expect(await setCommitRules({ organizationId: "o", userId: "u1" }, "env-prod", settings)).toEqual({ ok: true, changed: true });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "env-prod" }, data: { tags: ["prod", "merge:conversations-resolved", "merge:approvals:2", "merge:commit-message:ticket", "merge:author-domain:example.com"] } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.commit_rules_changed", detailJson: { environment: "Production", before: { approvals: 1, message: null, domains: [] }, after: settings } }));
  });

  it("changes nothing when the rules are the same, and refuses another workspace's environment", async () => {
    expect(await setCommitRules({ organizationId: "o", userId: "u1" }, "env-prod", { approvals: 1, message: null, domains: [] })).toEqual({ ok: true, changed: false });
    expect(m.update).not.toHaveBeenCalled();
    m.env.mockResolvedValueOnce(null);
    expect(await setCommitRules({ organizationId: "o", userId: "u1" }, "other", { approvals: 2, message: null, domains: [] })).toEqual({ ok: false, error: "not_found" });
  });
});
