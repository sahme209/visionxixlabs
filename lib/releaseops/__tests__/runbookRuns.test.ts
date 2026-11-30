import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "c".repeat(40);
const m = vi.hoisted(() => ({
  runbook: vi.fn(), env: vi.fn(), create: vi.fn(), runFind: vi.fn(), runFindThrow: vi.fn(), runUpdate: vi.fn(async () => ({})), runUpdateMany: vi.fn(async (): Promise<{ count: number }> => ({ count: 1 })),
  token: vi.fn(async (): Promise<unknown> => ({ ok: true, token: "t" })), ref: vi.fn(async (): Promise<unknown> => ({ ok: true, data: { commitSha: "c".repeat(40) } })),
  file: vi.fn(async (): Promise<string> => "present"), dispatch: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, data: { workflowRunId: "9", htmlUrl: "https://github.com/acme/ops/actions/runs/9" } })),
  observe: vi.fn(), audit: vi.fn(async (..._a: unknown[]) => true), enrolled: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => {
  const db = {
    workspaceRunbook: { findFirst: m.runbook, findMany: async () => [] },
    environment: { findFirst: m.env, findMany: async () => [] },
    runbookRun: { create: m.create, findFirst: m.runFind, findFirstOrThrow: m.runFindThrow, update: m.runUpdate, updateMany: m.runUpdateMany, findMany: async () => [] },
    $executeRaw: async () => 0,
  };
  return { prisma: { ...db, $transaction: async (fn: (t: typeof db) => Promise<unknown>) => fn(db) } };
});
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: m.enrolled }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token, parseRepositoryFullName: (s: string) => { const [owner, repo] = s.split("/"); return owner && repo ? { owner, repo } : null; } }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ dispatchWorkflow: m.dispatch, resolveGitReference: m.ref, getWorkflowRun: m.observe }));
vi.mock("../imageWorkflowVerification", () => ({ workflowFileAtCommit: m.file }));
vi.mock("../auditEventResponder", () => ({ appendAuditEvent: m.audit }));
import { decideRunbookRun, observeRunbookRun, startRunbookRun } from "../runbookRuns";

const steps = (approval: string) => [{ title: "Fail over the database", detail: "Promote the replica in the DR region.", approval }];
const row = (approval = "two_admins", extra: Record<string, unknown> = {}) => ({ id: "rb1", key: "ehr-failover", title: "EHR failover", trigger: "incident", enabled: true, version: 3, steps: steps(approval), repositoryFullName: "acme/ops", workflowFile: "failover.yml", executionRef: "main", environmentSlugs: ["production-dr"], ...extra });
const run = { id: "run1", organizationId: "o", runbookId: "rb1", runbookVersion: 3, environmentId: "e1", repositoryFullName: "acme/ops", workflowFile: "failover.yml", reason: "Primary region down", requestedBy: "op", requiredApprovals: 2, approvals: [], status: "awaiting_approval", expiresAt: new Date(Date.now() + 3_600_000), workflowRunId: null, dispatchCommitSha: null };
const start = (over: Record<string, unknown> = {}) => startRunbookRun({ organizationId: "o", userId: "op", roles: ["operator"], key: "ehr-failover", environment: "production-dr", reason: "Primary region is down (INC-42)", ...over } as never);

beforeEach(() => {
  vi.clearAllMocks();
  m.runbook.mockResolvedValue(row());
  m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: null });
  m.create.mockResolvedValue(run);
  m.runFind.mockResolvedValue(run);
  m.runFindThrow.mockResolvedValue(run);
});

describe("executable runbooks", () => {
  it("waits for two admins when a step needs them, then starts the workflow exactly once", async () => {
    expect(await start()).toEqual({ ok: true, data: { id: "run1", status: "awaiting_approval" } });
    expect(m.create.mock.calls[0][0]).toMatchObject({ data: { requiredApprovals: 2, runbookVersion: 3 } });
    expect(m.dispatch).not.toHaveBeenCalled();
    expect(await decideRunbookRun({ organizationId: "o", userId: "op", roles: ["admin"], runId: "run1", decision: "approve" })).toMatchObject({ ok: false, error: "self_approval_forbidden" });
    const first = await decideRunbookRun({ organizationId: "o", userId: "a1", roles: ["admin"], runId: "run1", decision: "approve" });
    expect(first).toMatchObject({ ok: true, data: { status: "awaiting_approval", approvals: 1 } });
    m.runFind.mockResolvedValue({ ...run, approvals: [{ userId: "a1", at: new Date().toISOString() }] });
    const second = await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" });
    expect(second).toMatchObject({ ok: true, data: { status: "queued" } });
    expect(m.dispatch).toHaveBeenCalledTimes(1);
    expect(m.dispatch.mock.calls[0][0]).toMatchObject({ owner: "acme", repo: "ops", workflowFile: "failover.yml", ref: "main", inputs: { runbook: "ehr-failover", environment: "production-dr", v19_runbook_run: "run1" } });
    expect(m.runUpdateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { dispatchCommitSha: HEAD } }));
  });

  it("runs at once when no step needs approval", async () => {
    m.runbook.mockResolvedValue(row("none"));
    m.create.mockResolvedValue({ ...run, requiredApprovals: 0 });
    m.runFindThrow.mockResolvedValue({ ...run, requiredApprovals: 0 });
    expect(await start()).toMatchObject({ ok: true, data: { status: "queued" } });
  });

  it.each([
    [{ roles: ["read_only"] }, "runbook_runner_role_required"],
    [{ environment: "production" }, "runbook_environment_not_allowed"],
    [{ reason: "short" }, "reason_required"],
  ])("refuses %o", async (over, error) => {
    expect(await start(over)).toMatchObject({ ok: false, error });
  });

  it("refuses runbooks without an execution, and respects freezes", async () => {
    m.runbook.mockResolvedValueOnce(row("none", { repositoryFullName: null, workflowFile: null }));
    expect(await start()).toMatchObject({ ok: false, error: "runbook_not_executable" });
    const t = Date.now();
    m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: { freezes: [{ startUtc: new Date(t - 60_000).toISOString(), endUtc: new Date(t + 3_600_000).toISOString(), reason: "Epic upgrade" }] } });
    expect(await start()).toMatchObject({ ok: false });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("never starts a run whose runbook changed after approval, or whose workflow is gone", async () => {
    m.runFind.mockResolvedValue({ ...run, approvals: [{ userId: "a1", at: new Date().toISOString() }] });
    m.runbook.mockResolvedValue(row("two_admins", { version: 4 }));
    expect(await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" })).toMatchObject({ ok: false, error: "runbook_changed_since_request" });
    m.runbook.mockResolvedValue(row());
    m.file.mockResolvedValueOnce("missing");
    expect(await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" })).toMatchObject({ ok: false, error: "workflow_file_missing" });
    expect(m.dispatch).not.toHaveBeenCalled();
  });

  it("records a run that executed another commit as a source mismatch", async () => {
    m.runFind.mockResolvedValue({ ...run, status: "queued", workflowRunId: "9", dispatchCommitSha: HEAD });
    m.observe.mockResolvedValue({ ok: true, data: { status: "completed", conclusion: "success", headSha: "d".repeat(40), updatedAt: new Date().toISOString() } });
    expect(await observeRunbookRun("o", "run1")).toEqual({ ok: true, data: { status: "completed", conclusion: "source_mismatch" } });
    m.observe.mockResolvedValue({ ok: true, data: { status: "completed", conclusion: "success", headSha: HEAD, updatedAt: new Date().toISOString() } });
    expect(await observeRunbookRun("o", "run1")).toEqual({ ok: true, data: { status: "completed", conclusion: "success" } });
  });
});
