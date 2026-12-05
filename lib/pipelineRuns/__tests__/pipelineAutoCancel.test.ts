import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  pipelineAutoCancel: { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  gitHubInstallation: { findMany: vi.fn() },
}));
const controlRun = vi.hoisted(() => vi.fn());
const authorized = vi.hoisted(() => vi.fn());
const audit = vi.hoisted(() => vi.fn());
const scopedToken = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("../runControl", () => ({ controlRun }));
vi.mock("@/lib/axiom/workspaceAuthority", () => ({ authorizedForOrganization: authorized }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: audit }));
vi.mock("../githubRunReader", () => ({ scopedToken }));

import { handleAutoCancelDelivery, setAutoCancel } from "../pipelineSpeedReader";

const T = (min: number) => new Date(Date.parse("2026-12-05T10:00:00Z") + min * 60_000).toISOString();
const run = (id: number, created: number, status: string) => ({ id, name: "Test", path: ".github/workflows/test.yml", event: "pull_request", head_branch: "feat", status, created_at: T(created), run_number: id });
const payload = (action = "requested") => ({ action, installation: { id: 77 }, repository: { full_name: "Acme/App", default_branch: "main" }, workflow_run: { ...run(10, 10, "queued"), workflow_id: 5 } });

beforeEach(() => {
  vi.clearAllMocks();
  db.pipelineAutoCancel.findMany.mockResolvedValue([{ organizationId: "org1", repositoryFullName: "acme/app", enabledByUserId: "u1" }]);
  db.gitHubInstallation.findMany.mockResolvedValue([{ organizationId: "org1" }]);
  authorized.mockResolvedValue(true);
  scopedToken.mockResolvedValue({ ok: true, token: "t", path: "Acme/App" });
  controlRun.mockResolvedValue({ ok: true, action: "cancel" });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify({ workflow_runs: url.includes("status=queued") ? [run(10, 10, "queued"), run(2, 2, "queued")] : [run(1, 1, "in_progress")] }), { status: 200 })));
});

describe("handleAutoCancelDelivery", () => {
  it("cancels the older runs the new run replaces, as the person who turned it on", async () => {
    const res = await handleAutoCancelDelivery("workflow_run", payload());
    expect(res).toEqual([{ organizationId: "org1", cancelled: 2, outcome: "checked" }]);
    expect(controlRun.mock.calls.map((c) => [c[0].runId, c[0].userId, c[0].reason])).toEqual([[2, "u1", "superseded_auto"], [1, "u1", "superseded_auto"]]);
    expect(db.pipelineAutoCancel.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { repositoryFullName: "acme/app" } }));
  });
  it("does nothing for other actions, other events or repositories without the switch", async () => {
    expect(await handleAutoCancelDelivery("workflow_run", payload("completed"))).toEqual([]);
    expect(await handleAutoCancelDelivery("push", payload())).toEqual([]);
    db.pipelineAutoCancel.findMany.mockResolvedValue([]);
    expect(await handleAutoCancelDelivery("workflow_run", payload())).toEqual([]);
    expect(controlRun).not.toHaveBeenCalled();
  });
  it("ignores a workspace whose GitHub installation did not send the delivery", async () => {
    db.gitHubInstallation.findMany.mockResolvedValue([{ organizationId: "other" }]);
    expect(await handleAutoCancelDelivery("workflow_run", payload())).toEqual([]);
    expect(controlRun).not.toHaveBeenCalled();
  });
  it("pauses and audits when the person who turned it on is no longer an owner or admin", async () => {
    authorized.mockResolvedValue(false);
    expect(await handleAutoCancelDelivery("workflow_run", payload())).toEqual([{ organizationId: "org1", cancelled: 0, outcome: "enabler_not_admin" }]);
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "pipeline_speed.auto_cancel_paused" }));
    expect(controlRun).not.toHaveBeenCalled();
  });
});

describe("setAutoCancel", () => {
  it("stores the repository lowercased with the enabler, audits, and turns off by deleting", async () => {
    expect(await setAutoCancel({ organizationId: "org1", userId: "u1", repository: "Acme/App", enabled: true })).toEqual({ ok: true, enabled: true });
    expect(db.pipelineAutoCancel.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { organizationId: "org1", repositoryFullName: "acme/app", enabledByUserId: "u1" } }));
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "pipeline_speed.auto_cancel_on" }));
    await setAutoCancel({ organizationId: "org1", userId: "u1", repository: "Acme/App", enabled: false });
    expect(db.pipelineAutoCancel.deleteMany).toHaveBeenCalledWith({ where: { organizationId: "org1", repositoryFullName: "acme/app" } });
  });
  it("refuses a repository the workspace has not connected", async () => {
    scopedToken.mockResolvedValue({ ok: false, error: "repository_not_in_workspace" });
    expect(await setAutoCancel({ organizationId: "org1", userId: "u1", repository: "x/y", enabled: true })).toEqual({ ok: false, error: "repository_not_in_workspace" });
    expect(db.pipelineAutoCancel.upsert).not.toHaveBeenCalled();
  });
});
