// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), own: vi.fn(), readCommit: vi.fn(), cancel: vi.fn(), rerun: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/db", () => ({ prisma: { orgMembership: { findUnique: m.own } } }));
vi.mock("@/lib/ci/ciJobHttp", () => ({ readCommitTestJob: m.readCommit, readTestJob: vi.fn(), cancelTestJob: m.cancel, rerunTestJob: m.rerun }));
import { GET } from "../route";
import { POST } from "../[id]/cancel/route";
import { POST as RERUN } from "../[id]/rerun/route";

const params = { params: Promise.resolve({ id: "job1" }) };
beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue({ userId: "me", organizationId: "org-1", role: "owner" });
  m.own.mockResolvedValue({ role: "read_only", acceptedAt: new Date(0) });
  m.readCommit.mockResolvedValue({ status: 200, body: { ok: true, data: null } });
  m.cancel.mockResolvedValue({ status: 403, body: { ok: false, error: "forbidden_role" } });
});

it("reads a commit's tests for a desktop session with github:read", async () => {
  const res = await GET(new NextRequest("https://app.test/api/desktop/runner-jobs?repository=acme/web&commit=abc1234"));
  expect(await res.json()).toEqual({ ok: true, data: null });
  expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "github:read", allowApiKey: false }));
  expect(m.readCommit).toHaveBeenCalledWith("org-1", "acme/web", "abc1234");
  m.resolve.mockResolvedValueOnce(null);
  expect((await GET(new NextRequest("https://app.test/api/desktop/runner-jobs"))).status).toBe(401);
});

it("stops tests with the membership role, never a time-limited elevation", async () => {
  const res = await POST(new NextRequest("https://app.test/api/desktop/runner-jobs/job1/cancel", { method: "POST" }), params);
  expect(res.status).toBe(403);
  expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "deploy:execute" }));
  expect(m.cancel).toHaveBeenCalledWith("org-1", "job1", { userId: "me", role: "read_only" });
  m.resolve.mockResolvedValueOnce(null);
  expect((await POST(new NextRequest("https://app.test/x", { method: "POST" }), params)).status).toBe(401);
  m.own.mockRejectedValueOnce(new Error("db"));
  expect((await POST(new NextRequest("https://app.test/x", { method: "POST" }), params)).status).toBe(503);
});

it("runs tests again with the membership role", async () => {
  m.rerun.mockResolvedValue({ status: 200, body: { ok: true, data: {} } });
  const res = await RERUN(new NextRequest("https://app.test/api/desktop/runner-jobs/job1/rerun", { method: "POST" }), params);
  expect(await res.json()).toEqual({ ok: true, data: {} });
  expect(m.rerun).toHaveBeenCalledWith("org-1", "job1", { userId: "me", role: "read_only" });
  expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "deploy:execute", route: "POST /api/desktop/runner-jobs/{id}/rerun" }));
});
