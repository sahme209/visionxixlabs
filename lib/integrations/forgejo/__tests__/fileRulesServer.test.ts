import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({
  envFirst: vi.fn(async (): Promise<unknown> => ({ id: "env-prod", name: "Production", tags: ["prod", "merge:approvals:2", "merge:ext-block:zip"] })),
  envMany: vi.fn(async (): Promise<unknown[]> => [{ id: "env-prod", tags: ["merge:path-block:infra/prod/", "merge:max-file-kb:2048"] }]),
  update: vi.fn(async () => ({})),
  repos: vi.fn(async (): Promise<unknown[]> => [{ id: "repo1", remoteOwner: "acme", remoteName: "api" }]),
  policies: vi.fn(async (): Promise<unknown[]> => [{ branchPattern: "main", repositoryId: "repo1", environment: { id: "env-prod", name: "Production", tags: [] } }]),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: {
  environment: { findFirst: m.envFirst, findMany: m.envMany, update: m.update },
  repository: { findMany: m.repos },
  branchEnvironmentPolicy: { findMany: m.policies },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { listFileRules, setFileRules } from "../fileRulesServer";

const ctx = { organizationId: "o", userId: "u" };

beforeEach(() => { vi.clearAllMocks(); });

describe("file rules settings", () => {
  it("lists every environment a V19 Code repository deploys to, with its rules", async () => {
    expect(await listFileRules("o")).toEqual([{
      environmentId: "env-prod", environment: "Production", branches: ["acme/api: main"],
      settings: { paths: ["infra/prod/"], extensions: [], maxFileKb: 2048 },
    }]);
  });

  it("lists nothing without V19 Code repositories", async () => {
    m.repos.mockResolvedValueOnce([]);
    expect(await listFileRules("o")).toEqual([]);
    expect(m.envMany).not.toHaveBeenCalled();
  });

  it("saves the rules as tags, keeps other tags, and audits before and after", async () => {
    expect(await setFileRules(ctx, "env-prod", { paths: ["infra/prod/"], extensions: ["exe"], maxFileKb: 5120 })).toEqual({ ok: true, changed: true });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "env-prod" }, data: { tags: ["prod", "merge:approvals:2", "merge:path-block:infra/prod/", "merge:ext-block:exe", "merge:max-file-kb:5120"] } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: "forgejo.file_rules_changed", subjectId: "env-prod", actorUserId: "u",
      detailJson: { environment: "Production", before: { paths: [], extensions: ["zip"], maxFileKb: null }, after: { paths: ["infra/prod/"], extensions: ["exe"], maxFileKb: 5120 } },
    }));
  });

  it("changes nothing when the rules are the same", async () => {
    expect(await setFileRules(ctx, "env-prod", { paths: [], extensions: ["zip"], maxFileKb: null })).toEqual({ ok: true, changed: false });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it("refuses bad input before reading anything, and an environment of another workspace", async () => {
    expect(await setFileRules(ctx, "env-prod", { paths: ["**"], extensions: [], maxFileKb: null })).toEqual({ ok: false, error: "path_invalid" });
    expect(m.envFirst).not.toHaveBeenCalled();
    m.envFirst.mockResolvedValueOnce(null);
    expect(await setFileRules(ctx, "env-x", { paths: [], extensions: [], maxFileKb: null })).toEqual({ ok: false, error: "not_found" });
    expect(m.envFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "env-x", organizationId: "o" } }));
  });

  it("still saves when the audit write fails", async () => {
    m.audit.mockRejectedValueOnce(new Error("down"));
    expect(await setFileRules(ctx, "env-prod", { paths: [], extensions: [], maxFileKb: 100 })).toEqual({ ok: true, changed: true });
  });
});
