// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  env: vi.fn(async (): Promise<unknown> => ({ slug: "prod", tags: ["auto-retry:2"], changeWindowRuleJson: null })),
  membership: vi.fn(async (): Promise<unknown> => ({ role: "operator" })),
  update: vi.fn(async () => ({ count: 1 })),
  rerun: vi.fn(async (_: { beforeWrite: () => Promise<void> }): Promise<{ ok: true; data: { rerun: true } } | { ok: false; error: string }> => ({ ok: true, data: { rerun: true } })),
  window: vi.fn((): { ok: boolean } => ({ ok: true })),
  archived: vi.fn(async (): Promise<string | null> => null),
  restriction: vi.fn(async (): Promise<{ removed: string[] } | "unavailable"> => ({ removed: [] })),
  governance: vi.fn(async () => undefined),
  audit: vi.fn(async (..._a: unknown[]) => true),
  webhook: vi.fn(async (..._a: unknown[]) => undefined),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, orgMembership: { findFirst: m.membership }, deploymentExecution: { updateMany: m.update } } }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ rerunFailedJobs: m.rerun }));
vi.mock("@/lib/releaseops/releaseGates", () => ({ changeWindowGate: m.window }));
vi.mock("@/lib/releaseops/archivedTenant", () => ({ archivedTenantOf: m.archived }));
vi.mock("@/lib/desktop/customRoleRestrictionReader", () => ({ createCustomRoleRestrictionReader: () => m.restriction }));
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: m.governance }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));

import { autoRetryFailedDeployment } from "../autoRetryDeployment";

const now = new Date("2026-12-01T10:00:00Z");
const execution = { id: "x1", organizationId: "o", environmentId: "env1", repositoryFullName: "acme/api", sourceCommitSha: "a".repeat(40), workflowRunId: "99", triggeredByUserId: "u1", autoRetryCount: 0, createdAt: new Date("2026-12-01T09:00:00Z") };
const go = (o: Partial<typeof execution> = {}, conclusion = "failure") => autoRetryFailedDeployment({ execution: { ...execution, ...o }, conclusion, owner: "acme", repo: "api", installationToken: "t", now });

beforeEach(() => {
  vi.clearAllMocks();
  m.env.mockResolvedValue({ slug: "prod", tags: ["auto-retry:2"], changeWindowRuleJson: null });
  m.membership.mockResolvedValue({ role: "operator" });
  m.update.mockResolvedValue({ count: 1 });
  m.rerun.mockResolvedValue({ ok: true, data: { rerun: true } });
  m.window.mockReturnValue({ ok: true });
  m.archived.mockResolvedValue(null);
  m.restriction.mockResolvedValue({ removed: [] });
});

describe("autoRetryFailedDeployment", () => {
  it("claims the attempt, re-runs the same run and announces an automatic retry", async () => {
    expect(await go()).toEqual({ retried: true, attempt: 1 });
    expect(m.update).toHaveBeenCalledWith({ where: { id: "x1", organizationId: "o", status: "completed", autoRetryCount: 0 }, data: { autoRetryCount: 1, status: "queued", conclusion: null, completedAt: null } });
    expect(m.rerun).toHaveBeenCalledWith(expect.objectContaining({ owner: "acme", repo: "api", workflowRunId: "99", installationToken: "t" }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "release.deploy_auto_retried", actorUserId: null }));
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "deployment.retried", data: expect.objectContaining({ automatic: true, attempt: 1, failedConclusion: "failure" }) }));
  });

  it("re-checks governance and the requester's authority right before the write", async () => {
    await go();
    const { beforeWrite } = m.rerun.mock.calls[0][0];
    m.membership.mockResolvedValue(null);
    await expect(beforeWrite()).rejects.toThrow("github_write_authority_unavailable");
    expect(m.governance).toHaveBeenCalled();
  });

  it("does nothing on an untagged environment or once the limit is used", async () => {
    m.env.mockResolvedValue({ slug: "prod", tags: [], changeWindowRuleJson: null });
    expect(await go()).toEqual({ retried: false, reason: "not_enabled" });
    m.env.mockResolvedValue({ slug: "prod", tags: ["auto-retry:2"], changeWindowRuleJson: null });
    expect(await go({ autoRetryCount: 2 })).toEqual({ retried: false, reason: "limit_reached" });
    expect(m.rerun).not.toHaveBeenCalled();
  });

  it("skips, audited, when the window is closed, the tenant archived or the requester can no longer deploy", async () => {
    m.window.mockReturnValue({ ok: false });
    expect(await go()).toEqual({ retried: false, reason: "change_window_closed" });
    m.window.mockReturnValue({ ok: true });
    m.archived.mockResolvedValue("acme");
    expect(await go()).toEqual({ retried: false, reason: "tenant_archived" });
    m.archived.mockResolvedValue(null);
    m.membership.mockResolvedValue({ role: "read_only" });
    expect(await go()).toEqual({ retried: false, reason: "requester_cannot_deploy" });
    m.membership.mockResolvedValue({ role: "operator" });
    m.restriction.mockResolvedValue({ removed: ["deploy:execute"] });
    expect(await go()).toEqual({ retried: false, reason: "requester_cannot_deploy" });
    expect(m.rerun).not.toHaveBeenCalled();
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "release.deploy_auto_retry_skipped" }));
  });

  it("lets only one observer claim a failure", async () => {
    m.update.mockResolvedValue({ count: 0 });
    expect(await go()).toEqual({ retried: false, reason: "already_handled" });
    expect(m.rerun).not.toHaveBeenCalled();
  });

  it("restores the failed outcome when GitHub refuses the re-run", async () => {
    m.rerun.mockResolvedValue({ ok: false, error: "github_http_403" });
    expect(await go()).toEqual({ retried: false, reason: "rerun_failed" });
    expect(m.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ autoRetryCount: 0, status: "completed", conclusion: "failure" }) }));
    expect(m.webhook).not.toHaveBeenCalled();
  });

  it("refuses (so the failure is announced) when storage can't be read", async () => {
    m.env.mockRejectedValue(new Error("db down"));
    expect(await go()).toEqual({ retried: false, reason: "auto_retry_unavailable" });
  });
});
