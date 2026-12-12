// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ run: vi.fn(), actor: vi.fn(), note: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/releaseops/governedRollback", () => ({ runGovernedRollback: m.run }));
vi.mock("@/lib/hosting/cockpitDeployAuthority", () => ({ resolveCockpitDeployActor: m.actor, createCockpitGithubWriteGuard: vi.fn() }));
vi.mock("@/lib/rollbackConfig/rollbackConfigStore", () => ({ noteUnattendedRollback: m.note }));

import { governedWatchRollback } from "../watchRollback";

const input = { organizationId: "org1", userId: "u1", executionId: "ex_prev", idempotencyKey: "k" };
beforeEach(() => { vi.clearAllMocks(); m.actor.mockResolvedValue({ ok: true }); m.note.mockResolvedValue("The rollback redeploys the code only; it leaves secret db_password as it is now."); });

it("writes down what the rollback leaves once it has started, because nobody saw the confirm", async () => {
  m.run.mockResolvedValue(Response.json({ ok: true, data: { execution: { id: "ex_rb" } } }));
  const r = await governedWatchRollback(input);
  expect(m.note).toHaveBeenCalledWith({ organizationId: "org1", targetExecutionId: "ex_prev", rollbackExecutionId: "ex_rb", by: "v19_watch", actorUserId: "u1" });
  expect(r).toEqual({ outcome: "rollback_started", detail: null, rollbackExecutionId: "ex_rb", note: "The rollback redeploys the code only; it leaves secret db_password as it is now." });
});

it("notes nothing for a rollback that was refused or is waiting for approval", async () => {
  m.run.mockResolvedValue(Response.json({ ok: false, error: "deploy_approval_required" }, { status: 409 }));
  expect((await governedWatchRollback(input)).outcome).toBe("rollback_waiting_approval");
  expect(m.note).not.toHaveBeenCalled();
});
