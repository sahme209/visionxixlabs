import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn(), check: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/watch/liveTruthStore", () => ({ readLiveTruth: m.read, checkNow: m.check }));
vi.mock("@/lib/watch/liveTruthProbe", () => ({ readVersion: vi.fn() }));

import { GET, POST } from "../route";

const session = { id: "ds1", organizationId: "org1", userId: "u1", role: "member", credentialKind: "desktop_session" };
const req = (method: string, body?: unknown) => new NextRequest("https://v19.test/api/desktop/live-truth", { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });

beforeEach(() => { vi.clearAllMocks(); m.session.mockResolvedValue(session); });

it("lists live truth for a desktop session only, never an API key", async () => {
  m.read.mockResolvedValue([{ serviceId: "svc1" }]);
  const res = await GET(req("GET"));
  expect(await res.json()).toEqual({ ok: true, data: { services: [{ serviceId: "svc1" }] } });
  expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredScope: "pipeline:read", allowApiKey: false }));
  expect(m.read).toHaveBeenCalledWith("org1");
  m.session.mockResolvedValue(null);
  expect((await GET(req("GET"))).status).toBe(401);
});

it("checks now for the person's workspace and maps refusals", async () => {
  m.check.mockResolvedValue({ ok: true, truth: { verdict: "matches" } });
  const res = await POST(req("POST", { action: "check", serviceId: "svc1" }));
  expect(await res.json()).toEqual({ ok: true, data: { truth: { verdict: "matches" } } });
  expect(m.check).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1" }, "svc1", expect.any(Function));
  m.check.mockResolvedValue({ ok: false, error: "read_recently" });
  expect((await POST(req("POST", { action: "check", serviceId: "svc1" }))).status).toBe(409);
  m.check.mockResolvedValue({ ok: false, error: "not_found" });
  expect((await POST(req("POST", { action: "check", serviceId: "svc1" }))).status).toBe(404);
  expect((await POST(req("POST", { action: "other" }))).status).toBe(400);
});

it("answers 503 when the store fails", async () => {
  m.read.mockRejectedValue(new Error("db down"));
  expect((await GET(req("GET"))).status).toBe(503);
});
