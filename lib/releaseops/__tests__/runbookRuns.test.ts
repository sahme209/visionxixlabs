import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const HEAD = "c".repeat(40);
const m = vi.hoisted(() => ({
  runbook: vi.fn(), env: vi.fn(), create: vi.fn(), runFind: vi.fn(), runFindThrow: vi.fn(), runUpdate: vi.fn(async () => ({})), runUpdateMany: vi.fn(async (): Promise<{ count: number }> => ({ count: 1 })),
  token: vi.fn(async (): Promise<unknown> => ({ ok: true, token: "t" })), ref: vi.fn(async (): Promise<unknown> => ({ ok: true, data: { commitSha: "c".repeat(40) } })),
  file: vi.fn(async (): Promise<string> => "present"), inputs: vi.fn(async (): Promise<string[] | "unknown"> => []), dispatch: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, data: { workflowRunId: "9", htmlUrl: "https://github.com/acme/ops/actions/runs/9" } })),
  observe: vi.fn(), audit: vi.fn(async (..._a: unknown[]) => true), enrolled: vi.fn(async () => undefined),
  envLevel: vi.fn(async () => 0), group: vi.fn(async (): Promise<unknown> => null), ticket: vi.fn(async (): Promise<unknown> => null),
  membership: vi.fn(async () => ({ accepted: ["op", "a1", "a2", "b1"], ownersAndAdmins: ["a1", "a2"] })),
}));
vi.mock("../deployApprovals", async () => ({ ...(await vi.importActual<object>("../deployApprovals")), requiredApprovalsFor: m.envLevel }));
vi.mock("../approverGroupStore", () => ({ readMembership: m.membership, readGroupMembers: async (_o: string, id: string | null) => (id ? ((await m.group()) as { memberUserIds: string[] } | null)?.memberUserIds ?? [] : null) }));
vi.mock("@/lib/db", () => {
  const db = {
    workspaceRunbook: { findFirst: m.runbook, findMany: async () => [] },
    environment: { findFirst: m.env, findMany: async () => [] },
    approverGroup: { findFirst: m.group },
    changeTicketRecord: { findMany: async () => { const r = await m.ticket(); return r ? [r] : []; } },
    apiKey: { findFirst: async () => ({ createdBy: "itsm-admin" }) },
    runbookRun: { create: m.create, findFirst: m.runFind, findFirstOrThrow: m.runFindThrow, update: m.runUpdate, updateMany: m.runUpdateMany, findMany: async () => [] },
    $executeRaw: async () => 0,
  };
  return { prisma: { ...db, $transaction: async (fn: (t: typeof db) => Promise<unknown>) => fn(db) } };
});
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: m.enrolled }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token, parseRepositoryFullName: (s: string) => { const [owner, repo] = s.split("/"); return owner && repo ? { owner, repo } : null; } }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ dispatchWorkflow: m.dispatch, resolveGitReference: m.ref, getWorkflowRun: m.observe }));
vi.mock("../imageWorkflowVerification", () => ({ workflowFileAtCommit: m.file, missingRunbookInputs: m.inputs }));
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
    expect(await start()).toEqual({ ok: true, data: { id: "run1", status: "awaiting_approval", requiredApprovals: 2 } });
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
    expect(await start()).toMatchObject({ ok: true, data: { status: "queued", requiredApprovals: 0 } });
  });

  it("makes a request made with an API key wait for a person, even when no step needs approval", async () => {
    m.runbook.mockResolvedValue(row("none"));
    const r = await start({ via: { apiKeyId: "key1", source: "pagerduty:INC-42" } });
    expect(r).toEqual({ ok: true, data: { id: "run1", status: "awaiting_approval", requiredApprovals: 1 } });
    expect(m.create.mock.calls[0][0]).toMatchObject({ data: { requiredApprovals: 1, requestedBy: "op" } });
    expect(m.dispatch).not.toHaveBeenCalled();
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "runbook.run_requested", actorUserId: "op", summary: expect.stringContaining("with an API key (pagerduty:INC-42)"), detailJson: expect.objectContaining({ viaApiKey: "key1", source: "pagerduty:INC-42", requiredApprovals: 1 }) }));
    // The key's owner can never approve the run the key asked for.
    m.runFind.mockResolvedValue({ ...run, requiredApprovals: 1 });
    expect(await decideRunbookRun({ organizationId: "o", userId: "op", roles: ["admin"], runId: "run1", decision: "approve" })).toMatchObject({ ok: false, error: "self_approval_forbidden" });
  });

  it("keeps the stronger step requirement for a request made with an API key", async () => {
    await start({ via: { apiKeyId: "key1", source: null } });
    expect(m.create.mock.calls[0][0]).toMatchObject({ data: { requiredApprovals: 2 } });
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
    expect(await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" })).toMatchObject({ ok: true, data: { status: "dispatch_failed", error: "runbook_changed_since_request" } });
    m.runbook.mockResolvedValue(row());
    m.file.mockResolvedValueOnce("missing");
    expect(await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" })).toMatchObject({ ok: true, data: { status: "dispatch_failed", error: "workflow_file_missing" } });
    m.inputs.mockResolvedValueOnce(["v19_runbook_run"]);
    expect(await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" })).toMatchObject({ ok: true, data: { status: "dispatch_failed", error: "runbook_workflow_inputs_missing" } });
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

describe("customer round 16: every gate again when the run starts", () => {
  const approvedRun = { ...run, approvals: [{ userId: "a1", at: new Date().toISOString() }] };
  it("never runs inside a freeze that started after the request", async () => {
    m.runFind.mockResolvedValue(approvedRun);
    const t = Date.now();
    m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: { freezes: [{ startUtc: new Date(t - 60_000).toISOString(), endUtc: new Date(t + 3_600_000).toISOString(), reason: "Incident" }] }, changeTicketRule: null, approverGroupId: null });
    expect(await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" })).toMatchObject({ ok: true, data: { status: "dispatch_failed", error: "deployment_freeze_active" } });
    expect(m.dispatch).not.toHaveBeenCalled();
  });
  it("round 20: re-checks a raised approval rule when the run starts", async () => {
    m.runFind.mockResolvedValue(approvedRun);
    m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: null, changeTicketRule: null, approverGroupId: null });
    m.envLevel.mockResolvedValue(5);
    expect(await decideRunbookRun({ organizationId: "o", userId: "a2", roles: ["owner"], runId: "run1", decision: "approve" })).toMatchObject({ ok: true, data: { status: "dispatch_failed", error: "approval_rule_raised" } });
    expect(m.dispatch).not.toHaveBeenCalled();
  });
  it("uses the environment's approver group and approval level", async () => {
    m.runbook.mockResolvedValue(row("none"));
    m.envLevel.mockResolvedValue(3);
    m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: null, changeTicketRule: null, approverGroupId: "cab" });
    m.membership.mockResolvedValue({ accepted: ["op", "a1", "a2", "b1", "b2", "b3"], ownersAndAdmins: ["a1", "a2"] });
    m.group.mockResolvedValue({ memberUserIds: ["b1", "b2", "b3"] });
    await start();
    expect(m.create.mock.calls[0][0]).toMatchObject({ data: { requiredApprovals: 3, approverGroupId: "cab" } });
    m.runFind.mockResolvedValue({ ...run, requiredApprovals: 3, approverGroupId: "cab" });
    m.group.mockResolvedValue({ memberUserIds: ["b1"] });
    expect(await decideRunbookRun({ organizationId: "o", userId: "a1", roles: ["admin"], runId: "run1", decision: "approve" })).toMatchObject({ ok: false, error: "not_in_approver_group" });
    expect(await decideRunbookRun({ organizationId: "o", userId: "b1", roles: ["operator"], runId: "run1", decision: "approve" })).toMatchObject({ ok: true });
  });
  it("refuses a run that needs more approvers than the workspace has, instead of waiting forever", async () => {
    m.runbook.mockResolvedValue(row("two_admins"));
    m.envLevel.mockResolvedValue(0);
    m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: null, changeTicketRule: null, approverGroupId: null });
    m.membership.mockResolvedValue({ accepted: ["op", "a1"], ownersAndAdmins: ["a1"] });
    expect(await start()).toMatchObject({ ok: false, error: "not_enough_approvers" });
    expect(m.create).not.toHaveBeenCalled();
    m.membership.mockResolvedValue({ accepted: ["op", "a1", "a2", "b1"], ownersAndAdmins: ["a1", "a2"] });
  });
  it("needs an approved change ticket where the environment requires one", async () => {
    m.envLevel.mockResolvedValue(0);
    m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: null, changeTicketRule: { provider: "servicenow" }, approverGroupId: null });
    expect(await start()).toMatchObject({ ok: false, error: "change_ticket_required" });
    m.ticket.mockResolvedValue({ provider: "servicenow", ticketKey: "CHG0012345", state: "approved", environmentSlug: "production-dr", commitSha: null, windowStart: null, windowEnd: null, createdAt: new Date() });
    expect(await start({ changeTicket: "CHG0012345" })).toMatchObject({ ok: true });
    expect(m.create.mock.calls[0][0]).toMatchObject({ data: { changeTicket: "CHG0012345" } });
  });
});

it("a step that needs admins can't be approved by an operator in the approver group", async () => {
  m.runbook.mockResolvedValue(row("two_admins"));
  m.runFind.mockResolvedValue({ ...run, approverGroupId: "cab" });
  m.env.mockResolvedValue({ id: "e1", slug: "production-dr", changeWindowRuleJson: null, changeTicketRule: null, approverGroupId: "cab" });
  m.group.mockResolvedValue({ memberUserIds: ["b1", "a1"] });
  expect(await decideRunbookRun({ organizationId: "o", userId: "b1", roles: ["operator"], runId: "run1", decision: "approve" })).toMatchObject({ ok: false, error: "workspace_admin_required" });
  expect(await decideRunbookRun({ organizationId: "o", userId: "a1", roles: ["admin"], runId: "run1", decision: "approve" })).toMatchObject({ ok: true });
});
