import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ ctx: vi.fn(), actor: vi.fn(), sameOrigin: vi.fn(), read: vi.fn(), restore: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/hosting/cockpitDeployAuthority", () => ({ resolveCockpitDeployActor: m.actor }));
vi.mock("@/lib/rollbackConfig/rollbackConfigStore", () => ({ readRollbackConfig: m.read, requestRestores: m.restore }));
vi.mock("@/lib/flags/v19/flagsHttp", () => ({ canChangeFlags: (roles: string[]) => roles.some((r) => ["owner", "admin", "operator"].includes(r)) }));

import { GET, POST } from "../route";

const signedIn = (role: string) => ({ isAuthenticated: true, organizationId: "org1", userId: "u1", roles: [role] });
const canDeploy = { ok: true, actor: { organizationId: "org1", userId: "u1", capabilities: ["deploy:execute"], via: "cockpit" } };
const get = (id = "ex1") => new NextRequest(`https://v19.test/api/control/rollback-config?executionId=${id}`);
const post = (body: unknown) => new NextRequest("https://v19.test/api/control/rollback-config", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => { vi.clearAllMocks(); m.sameOrigin.mockReturnValue(true); m.actor.mockResolvedValue(canDeploy); });

it("reads the report for any member and says what this person may restore", async () => {
  m.ctx.mockResolvedValue(signedIn("operator"));
  m.read.mockResolvedValue({ ok: true, report: { verdict: "code_only", items: [] }, environmentId: "env1", environmentSlug: "prod", commitSha: "abc" });
  const res = await GET(get());
  expect(await res.json()).toEqual({ ok: true, data: { report: { verdict: "code_only", items: [] }, canRestoreSecrets: false, canRestoreFlags: true } });
  expect(m.read).toHaveBeenCalledWith("org1", "ex1", { migrations: true });
});

it("offers nothing to restore to someone who can't deploy now", async () => {
  m.ctx.mockResolvedValue(signedIn("owner"));
  m.actor.mockResolvedValue({ ok: false, status: 403, error: "deploy_permission_required" });
  m.read.mockResolvedValue({ ok: true, report: { items: [] }, environmentId: "env1", environmentSlug: "prod", commitSha: null });
  expect((await (await GET(get())).json()).data).toMatchObject({ canRestoreSecrets: false, canRestoreFlags: false });
});

it("refuses bad ids, unknown executions, read failures and non-members", async () => {
  m.ctx.mockResolvedValue(signedIn("owner"));
  expect((await GET(get("../x"))).status).toBe(400);
  m.read.mockResolvedValue({ ok: false, error: "execution_not_found" });
  expect((await GET(get())).status).toBe(404);
  m.read.mockRejectedValue(new Error("db"));
  expect((await GET(get())).status).toBe(503);
  m.ctx.mockResolvedValue({ isAuthenticated: false, roles: [] });
  expect((await GET(get())).status).toBe(403);
});

it("files restores with the person's roles, same origin and a deploying role only", async () => {
  m.ctx.mockResolvedValue(signedIn("admin"));
  m.restore.mockResolvedValue({ ok: true, outcomes: [{ id: "flag:a", ok: true, status: "awaiting_approval" }] });
  const res = await POST(post({ action: "restore", executionId: "ex1", items: ["flag:a"] }));
  expect(await res.json()).toEqual({ ok: true, data: { outcomes: [{ id: "flag:a", ok: true, status: "awaiting_approval" }] } });
  expect(m.restore).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", canManageSecrets: true, canChangeFlags: true }, "ex1", ["flag:a"]);
  m.restore.mockResolvedValue({ ok: false, error: "nothing_to_restore" });
  expect((await POST(post({ action: "restore", executionId: "ex1", items: [] }))).status).toBe(409);
  expect((await POST(post({ action: "other", executionId: "ex1", items: [] }))).status).toBe(400);
  m.actor.mockResolvedValue({ ok: false, status: 403, error: "deploy_permission_required" });
  expect((await POST(post({ action: "restore", executionId: "ex1", items: ["flag:a"] }))).status).toBe(403);
  m.sameOrigin.mockReturnValue(false);
  expect((await POST(post({ action: "restore", executionId: "ex1", items: ["flag:a"] }))).status).toBe(403);
  expect(m.restore).toHaveBeenCalledTimes(2);
});
