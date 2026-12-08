import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), overview: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/guard/guardServer", () => ({ guardOverview: m.overview }));

import { GET } from "../route";

const req = () => new NextRequest("https://v19.test/api/desktop/guard");
beforeEach(() => { vi.clearAllMocks(); m.session.mockResolvedValue({ organizationId: "org1", userId: "u1" }); });

it("lists production environments with their guard, for a desktop session only", async () => {
  m.overview.mockResolvedValue([{ environmentId: "e1", slug: "prod", name: "Production", on: true, soakMinutes: 30, sloTarget: 99.9, report: { verdict: "clear", rules: [] } }]);
  const res = await GET(req());
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, data: { environments: [{ environmentId: "e1", name: "Production", on: true, soakMinutes: 30, report: { verdict: "clear", rules: [] } }] } });
  expect(m.overview).toHaveBeenCalledWith("org1");
  expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredScope: "pipeline:read", allowApiKey: false }));
  m.session.mockResolvedValue(null);
  expect((await GET(req())).status).toBe(401);
});

it("says unavailable instead of an empty list when the guard can't be read", async () => {
  m.overview.mockRejectedValue(new Error("db"));
  const res = await GET(req());
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ ok: false, error: "guard_unavailable" });
});
