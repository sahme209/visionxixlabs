// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  execution: { id: "x1", environmentId: "env1", repositoryFullName: "acme/api", sourceRef: "main", sourceCommitSha: "a".repeat(40), status: "in_progress", conclusion: null as string | null, workflowRunId: "99" as string | null, createdAt: new Date("2026-12-01T09:00:00Z") },
  cancel: vi.fn(async () => ({ ok: true as const, data: { cancelled: true as const } })),
  rerun: vi.fn(async () => ({ ok: true as const, data: { rerun: true as const } })),
  window: vi.fn((): { ok: true } | { ok: false; error: string } => ({ ok: true })),
  update: vi.fn(async () => ({ count: 1 })),
  webhook: vi.fn(async () => undefined),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: vi.fn(async () => ({ tags: [], changeWindowRuleJson: null })) }, deploymentExecution: { updateMany: m.update } } }));
vi.mock("@/lib/releaseops/observeDeploymentExecution", () => ({ observeDeploymentExecution: vi.fn(async () => ({ ok: true, execution: m.execution })) }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ cancelWorkflowRun: m.cancel, rerunFailedJobs: m.rerun }));
vi.mock("@/lib/releaseops/releaseGates", () => ({ changeWindowGate: m.window }));
vi.mock("@/lib/releaseops/archivedTenant", () => ({ archivedTenantOf: vi.fn(async () => null) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => true) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: m.webhook }));

import { controlDeploymentRun, runControlDecision } from "../deploymentRunControl";

const now = new Date("2026-12-01T10:00:00Z");
const guard = Object.assign(async () => undefined, { resolveToken: vi.fn(async () => ({ ok: true as const, token: "t" })) });
const run = (action: "cancel" | "retry") => controlDeploymentRun({ action, executionId: "x1", actor: { organizationId: "o", userId: "u1", capabilities: ["deploy:execute"], via: "desktop_session" }, writeGuard: () => guard, now });

beforeEach(() => { vi.clearAllMocks(); Object.assign(m.execution, { status: "in_progress", conclusion: null, workflowRunId: "99" }); m.window.mockReturnValue({ ok: true }); });

describe("runControlDecision", () => {
  const ex = (o: Partial<typeof m.execution>) => ({ ...m.execution, ...o });
  it("cancels only unfinished, tracked runs", () => {
    expect(runControlDecision("cancel", ex({}), now)).toEqual({ ok: true });
    expect(runControlDecision("cancel", ex({ status: "completed", conclusion: "success" }), now)).toMatchObject({ error: "deployment_already_finished" });
    expect(runControlDecision("cancel", ex({ workflowRunId: null }), now)).toMatchObject({ error: "deployment_not_tracked" });
  });
  it("retries only failed runs within 24 hours", () => {
    expect(runControlDecision("retry", ex({ status: "completed", conclusion: "failure" }), now)).toEqual({ ok: true });
    expect(runControlDecision("retry", ex({}), now)).toMatchObject({ error: "deployment_still_running" });
    expect(runControlDecision("retry", ex({ status: "completed", conclusion: "success" }), now)).toMatchObject({ error: "deployment_did_not_fail" });
    expect(runControlDecision("retry", ex({ status: "completed", conclusion: "failure", createdAt: new Date("2026-11-29T00:00:00Z") }), now)).toMatchObject({ error: "retry_window_passed" });
  });
});

describe("controlDeploymentRun", () => {
  it("cancels through the guard and announces it", async () => {
    const res = await run("cancel");
    expect(res.status).toBe(200);
    expect(m.cancel).toHaveBeenCalledWith(expect.objectContaining({ owner: "acme", repo: "api", workflowRunId: "99", beforeWrite: guard }));
    expect(m.webhook).toHaveBeenCalledWith(expect.objectContaining({ eventKind: "deployment.cancelled" }));
  });
  it("reports a run that finished before the cancel landed", async () => {
    m.cancel.mockResolvedValueOnce({ ok: true, data: { cancelled: false, reason: "already_finished" } } as never);
    expect((await run("cancel")).status).toBe(409);
  });
  it("retries a failed run after re-checking the change window, and refuses inside a freeze", async () => {
    Object.assign(m.execution, { status: "completed", conclusion: "failure" });
    expect((await run("retry")).status).toBe(200);
    expect(m.rerun).toHaveBeenCalled();
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "queued" }) }));
    m.rerun.mockClear();
    m.window.mockReturnValue({ ok: false, error: "deployment_freeze_active" });
    const res = await run("retry");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("deployment_freeze_active");
    expect(m.rerun).not.toHaveBeenCalled();
  });
});
