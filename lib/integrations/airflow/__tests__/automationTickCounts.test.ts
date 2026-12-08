import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), rules: vi.fn(), executions: vi.fn(), runs: vi.fn(), trigger: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {
  airflowAutomation: { groupBy: async () => [{ organizationId: "org-1" }], findMany: mocks.rules, findFirst: async () => ({ id: "rule-1" }), update: vi.fn(), updateMany: async () => ({ count: 1 }) },
  tenantIntegrationConnection: { findFirst: async () => ({ id: "conn-1" }) },
  airflowAutomationExecution: { findMany: mocks.executions, findUnique: async () => null, create: async () => ({ id: "new-1" }) },
  airflowDagRunSnapshot: { upsert: vi.fn() },
} }));
vi.mock("../connection", () => ({ loadAirflowClient: async () => ({ connectionId: "conn-1", connectionUpdatedAt: new Date(0), client: { listDagRuns: mocks.runs, triggerDag: mocks.trigger } }) }));
vi.mock("../automationExecutor", () => ({ executeAirflowAutomation: mocks.execute }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn() }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: async () => undefined }));
import { AIRFLOW_TICK_BUDGET_MS, runAirflowAutomationTick } from "../automationTick";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rules.mockResolvedValue([]);
  mocks.executions.mockImplementation(async ({ where }) => where.status === "failed" ? [{ id: "retry-1", decidedByUserId: "approver-1" }] : []);
  mocks.runs.mockResolvedValue([]);
});

describe("Airflow tick limits", () => {
  it("keeps going after a retry throws, and counts it", async () => {
    mocks.executions.mockImplementation(async ({ where }) => where.status === "failed" ? [{ id: "retry-1", decidedByUserId: "a" }, { id: "retry-2", decidedByUserId: "a" }] : []);
    mocks.execute.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce({ ok: true, result: {} });
    expect(await runAirflowAutomationTick()).toMatchObject({ actions: 1, errors: 1 });
    expect(mocks.execute).toHaveBeenCalledTimes(2);
  });

  it("follows only recent deployments, newest first, at most 100", async () => {
    const now = new Date("2026-12-08T00:00:00Z");
    await runAirflowAutomationTick(now);
    const reconcile = mocks.executions.mock.calls.map(([args]) => args).find((a) => a.where.status === "succeeded");
    expect(reconcile).toMatchObject({ orderBy: { completedAt: "desc" }, take: 100, where: { completedAt: { gte: new Date("2026-11-24T00:00:00Z") } } });
  });

  it("stops starting new workspaces once the time budget is spent", async () => {
    let t = 0;
    mocks.execute.mockImplementation(async () => { t = AIRFLOW_TICK_BUDGET_MS + 1; return { ok: true, result: {} }; });
    expect(await runAirflowAutomationTick(new Date(), () => t)).toMatchObject({ organizations: 1, deferred: 0, actions: 1 });
    // Budget already spent when the run starts: nothing runs, the workspace is deferred.
    expect(await runAirflowAutomationTick(new Date(), () => (t += AIRFLOW_TICK_BUDGET_MS + 1))).toMatchObject({ deferred: 1, actions: 0 });
  });
});

describe("Airflow tick recorded outcomes", () => {
  it.each([false, true])("keeps one provider run for a scheduled occurrence across overlapping/retried ticks (lost response: %s)", async (loseResponse) => {
    mocks.executions.mockResolvedValue([]);
    mocks.rules.mockResolvedValue([{ id: "rule-1", connectionId: "conn-1", dagId: "daily", triggerMode: "schedule", scheduleCron: "0 * * * *", nextScheduledAt: new Date("2026-10-15T10:00:00Z"), createdAt: new Date("2026-10-01T00:00:00Z"), updatedAt: new Date(0) }]);
    const accepted = new Set<string>();
    let calls = 0;
    mocks.trigger.mockImplementation(async (dagId, _conf, suppliedRunId) => {
      calls += 1;
      const dagRunId = suppliedRunId ?? `fresh-${calls}`;
      accepted.add(dagRunId);
      if (loseResponse && calls === 1) throw new Error("response_lost_after_acceptance");
      return { dagId, dagRunId, state: "queued", logicalDate: null, startedAt: null, endedAt: null };
    });
    await Promise.all([runAirflowAutomationTick(new Date("2026-10-15T10:01:00Z")), runAirflowAutomationTick(new Date("2026-10-15T10:02:00Z"))]);
    expect(accepted.size).toBe(1);
    expect(mocks.trigger).toHaveBeenCalledWith("daily", { axiom_automation_id: "rule-1" }, expect.stringMatching(/^axiom_schedule__/));
  });
  it.each([
    [{ ok: true, result: {} }, 1, 0],
    [{ ok: false, error: "airflow_provider_outcome_unknown" }, 0, 1],
    [{ ok: false, error: "airflow_approval_authority_required" }, 0, 1],
    [{ ok: false, error: "airflow_execution_not_actionable" }, 0, 0],
    [{ ok: false, error: "airflow_automation_disabled" }, 0, 0],
  ])("counts retry result %j accurately", async (result, actions, errors) => {
    mocks.execute.mockResolvedValue(result);
    expect(await runAirflowAutomationTick()).toMatchObject({ actions, errors });
    expect(mocks.execute).toHaveBeenCalledWith("retry-1", "approver-1");
  });

  it.each([
    [null, "2026-10-15T10:00:00Z", 0],
    ["invalid", "2026-10-15T10:00:00Z", 0],
    ["2026-10-15T10:00:00Z", "invalid", 0],
    ["2026-10-15T10:00:00Z", null, 0],
    ["2026-10-15T10:00:00Z", "2026-10-15T09:00:00Z", 0],
    ["2026-10-15T10:00:00Z", "2026-10-15T10:00:00Z", 1],
    ["2026-10-15T10:00:00Z", "2026-10-15T11:00:00Z", 1],
  ])("only proposes dependency-gated actions with correlatable freshness (source %s, dependency %s)", async (sourceDate, dependencyDate, proposals) => {
    mocks.rules.mockResolvedValue([{ id: "rule-1", connectionId: "conn-1", name: "Fixture", dagId: "dag-1", triggerMode: "completion", dependencyDagIds: ["upstream"], requiredDagState: "success", createdAt: new Date(0), actionType: "open_pull_request", approvalRequired: false }]);
    mocks.executions.mockResolvedValue([]);
    mocks.runs.mockImplementation(async (dagId) => [{ dagId, dagRunId: "run-1", state: "success", logicalDate: dagId === "upstream" ? dependencyDate : sourceDate, startedAt: null, endedAt: null }]);
    mocks.execute.mockResolvedValue({ ok: true, result: {} });
    expect(await runAirflowAutomationTick()).toMatchObject({ proposals, actions: proposals });
    expect(mocks.execute).toHaveBeenCalledTimes(proposals);
  });

  it("does not count a newly proposed action's uncertain outcome as success", async () => {
    mocks.rules.mockResolvedValue([{ id: "rule-1", connectionId: "conn-1", name: "Fixture", dagId: "dag-1", triggerMode: "completion", dependencyDagIds: [], requiredDagState: "success", createdAt: new Date(0), actionType: "open_pull_request", approvalRequired: false }]);
    mocks.executions.mockResolvedValue([]);
    mocks.runs.mockResolvedValue([{ dagId: "dag-1", dagRunId: "run-1", state: "success", logicalDate: null, startedAt: "2026-10-15T10:00:00Z", endedAt: null }]);
    mocks.execute.mockResolvedValue({ ok: false, error: "airflow_provider_outcome_unknown" });
    expect(await runAirflowAutomationTick()).toMatchObject({ proposals: 1, actions: 0, errors: 1 });
  });

  it.each([
    [null, null, 0],
    [null, "invalid", 0],
    [null, "2026-10-15T09:59:59Z", 0],
    [null, "2026-10-15T10:00:00Z", 1],
    [null, "2026-10-15T10:01:00Z", 1],
    ["invalid", "2026-10-15T10:01:00Z", 0],
    ["2026-10-15T09:59:59Z", "2026-10-15T10:01:00Z", 0],
  ])("requires a current observed source date before proposing (logical %s, start %s)", async (logicalDate, startedAt, proposals) => {
    mocks.rules.mockResolvedValue([{ id: "rule-1", connectionId: "conn-1", name: "Fixture", dagId: "dag-1", triggerMode: "dag_completion", dependencyDagIds: [], requiredDagState: "success", createdAt: new Date("2026-10-15T10:00:00Z"), actionType: "none", approvalRequired: false }]);
    mocks.executions.mockResolvedValue([]); mocks.execute.mockResolvedValue({ ok: true, result: { action: "none" } });
    mocks.runs.mockResolvedValue([{ dagId: "dag-1", dagRunId: "run-1", state: "success", logicalDate, startedAt, endedAt: null }]);
    expect(await runAirflowAutomationTick()).toMatchObject({ proposals, actions: proposals, errors: 0 });
    expect(mocks.execute).toHaveBeenCalledTimes(proposals);
  });
});

it.each(["schedule", "completion"])("refuses a %s rule bound to another Airflow connection before provider IO", async triggerMode => {
  mocks.executions.mockResolvedValue([]);
  mocks.rules.mockResolvedValue([{id: "old-rule", connectionId: "retired-connection",
    dagId: "daily", triggerMode, scheduleCron: "0 * * * *",
    nextScheduledAt: new Date(0), createdAt: new Date(0),
    dependencyDagIds: [], requiredDagState: "success",
    actionType: "none", approvalRequired: false}]);
  mocks.trigger.mockResolvedValue({dagId: "daily", dagRunId: "wrong-target", state: "queued", logicalDate: null, startedAt: null, endedAt: null});
  expect(await runAirflowAutomationTick(new Date("2026-10-21T10:00:00Z"))).toMatchObject({proposals: 0, actions: 0, errors: 1});
  expect(mocks.trigger).not.toHaveBeenCalled();
  expect(mocks.runs).not.toHaveBeenCalled();
  expect(mocks.execute).not.toHaveBeenCalled();
});
