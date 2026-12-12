import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn(), count: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/iam/accessGovernanceHttp", () => ({ readPrivilegedAccess: m.read, writePrivilegedAccess: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { orgMembership: { count: m.count } } }));

import { GET } from "../route";

const req = () => new NextRequest("https://v19.test/api/desktop/privileged-access");
const data = { policy: { enabled: true }, mine: [], grants: [] };
beforeEach(() => { vi.clearAllMocks(); m.read.mockResolvedValue({ status: 200, body: { ok: true, data } }); m.count.mockResolvedValue(3); });

it("tells owners and admins how many people hold admin rights all the time", async () => {
  m.session.mockResolvedValue({ organizationId: "org1", userId: "u1", role: "admin" });
  const res = await GET(req());
  expect(await res.json()).toEqual({ ok: true, data: { ...data, standing: 3 } });
  expect(m.count).toHaveBeenCalledWith({ where: { organizationId: "org1", role: { in: ["owner", "admin"] } } });
});

it("says the count is unknown, never zero, when it can't be read", async () => {
  m.session.mockResolvedValue({ organizationId: "org1", userId: "u1", role: "owner" });
  m.count.mockRejectedValue(new Error("db"));
  expect((await (await GET(req())).json()).data.standing).toBeNull();
});

it("never counts for other roles, and leaves a failed read as it is", async () => {
  m.session.mockResolvedValue({ organizationId: "org1", userId: "u2", role: "developer" });
  expect(await (await GET(req())).json()).toEqual({ ok: true, data });
  expect(m.count).not.toHaveBeenCalled();
  m.session.mockResolvedValue({ organizationId: "org1", userId: "u1", role: "admin" });
  m.read.mockResolvedValue({ status: 503, body: { ok: false, error: "privileged_access_unavailable" } });
  const res = await GET(req());
  expect(res.status).toBe(503);
  expect(m.count).not.toHaveBeenCalled();
  m.session.mockResolvedValue(null);
  expect((await GET(req())).status).toBe(401);
});
