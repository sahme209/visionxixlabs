import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn(), restore: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/rollbackConfig/rollbackConfigStore", () => ({ readRollbackConfig: m.read, requestRestores: m.restore }));
vi.mock("@/lib/flags/v19/flagsHttp", () => ({ canChangeFlags: (roles: string[]) => roles.some((r) => ["owner", "admin", "operator"].includes(r)) }));

import { GET, POST } from "../route";

const session = (role: string, caps: string[] = ["deploy:execute"]) => ({ organizationId: "org1", userId: "u1", role, capabilities: caps });
const get = (id = "ex1") => new NextRequest(`https://v19.test/api/desktop/rollback-config?executionId=${id}`);
const post = (body: unknown) => new NextRequest("https://v19.test/api/desktop/rollback-config", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => { vi.clearAllMocks(); });

it("reads the report for the workspace and says what this person may restore", async () => {
  m.session.mockResolvedValue(session("operator"));
  m.read.mockResolvedValue({ ok: true, report: { verdict: "code_only", items: [] }, environmentId: "env1", environmentSlug: "prod", commitSha: "abc" });
  const res = await GET(get());
  expect(await res.json()).toEqual({ ok: true, data: { report: { verdict: "code_only", items: [] }, canRestoreSecrets: false, canRestoreFlags: true } });
  expect(m.read).toHaveBeenCalledWith("org1", "ex1", { migrations: true });
  expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredScope: "pipeline:read", allowApiKey: false }));
});

it("offers nothing to restore without the deploy capability", async () => {
  m.session.mockResolvedValue(session("owner", []));
  m.read.mockResolvedValue({ ok: true, report: { items: [] }, environmentId: "env1", environmentSlug: "prod", commitSha: null });
  expect((await (await GET(get())).json()).data).toMatchObject({ canRestoreSecrets: false, canRestoreFlags: false });
});

it("refuses bad ids, unknown executions and missing sessions", async () => {
  m.session.mockResolvedValue(session("owner"));
  expect((await GET(get("../x"))).status).toBe(400);
  m.read.mockResolvedValue({ ok: false, error: "execution_not_found" });
  expect((await GET(get())).status).toBe(404);
  m.read.mockRejectedValue(new Error("db"));
  expect((await GET(get())).status).toBe(503);
  m.session.mockResolvedValue(null);
  expect((await GET(get())).status).toBe(401);
});

it("files restores with the person's roles and needs a deploying session", async () => {
  m.session.mockResolvedValue(session("admin"));
  m.restore.mockResolvedValue({ ok: true, outcomes: [{ id: "flag:a", ok: true, status: "awaiting_approval" }] });
  const res = await POST(post({ action: "restore", executionId: "ex1", items: ["flag:a"] }));
  expect(await res.json()).toEqual({ ok: true, data: { outcomes: [{ id: "flag:a", ok: true, status: "awaiting_approval" }] } });
  expect(m.restore).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", canManageSecrets: true, canChangeFlags: true }, "ex1", ["flag:a"]);
  expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "deploy:execute", requireWorkspaceMembership: true, allowApiKey: false }));
  m.restore.mockResolvedValue({ ok: false, error: "nothing_to_restore" });
  expect((await POST(post({ action: "restore", executionId: "ex1", items: [] }))).status).toBe(409);
  expect((await POST(post({ action: "other", executionId: "ex1", items: [] }))).status).toBe(400);
});
