// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), policy: vi.fn(), targets: vi.fn(), visits: vi.fn(), record: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/preview/previewStore", () => ({ readPreviewPolicy: m.policy, listPreviewTargets: m.targets, listPreviewVisits: m.visits, recordPreviewVisit: m.record }));

import { GET } from "../route";
import { POST } from "../visits/route";

const post = (body: string) => POST(new NextRequest("http://x/api/desktop/preview/visits", { method: "POST", body }));

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ userId: "u1", organizationId: "org1", role: "member" });
  m.policy.mockResolvedValue({ enabled: true, addedHosts: [] });
  m.targets.mockResolvedValue([{ host: "staging.acme.com" }]);
  m.visits.mockResolvedValue([]);
});

describe("GET /api/desktop/preview", () => {
  it("needs a signed-in desktop session and never accepts an API key", async () => {
    m.session.mockResolvedValue(null);
    expect((await GET(new NextRequest("http://x/api/desktop/preview"))).status).toBe(401);
    expect(m.session.mock.calls[0]![1]).toMatchObject({ allowApiKey: false });
  });

  it("returns the registered addresses and recent visits, never cached", async () => {
    const response = await GET(new NextRequest("http://x/api/desktop/preview"));
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect((await response.json()).data).toEqual({ enabled: true, canManage: false, targets: [{ host: "staging.acme.com" }], visits: [] });
  });

  it("returns no addresses at all when the preview window is switched off", async () => {
    m.policy.mockResolvedValue({ enabled: false, addedHosts: ["qa.acme.com"] });
    const body = await (await GET(new NextRequest("http://x/api/desktop/preview"))).json();
    expect(body.data).toMatchObject({ enabled: false, targets: [] });
    expect(m.targets).not.toHaveBeenCalled();
  });
});

describe("POST /api/desktop/preview/visits", () => {
  it("needs a signed-in desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await post("{}")).status).toBe(401);
    expect(m.record).not.toHaveBeenCalled();
  });

  it("records for the session's own workspace and person, whatever the body claims", async () => {
    m.record.mockResolvedValue({ ok: true, visit: { id: "pv1" } });
    const response = await post(JSON.stringify({ host: "staging.acme.com", organizationId: "other", userId: "someone" }));
    expect(await response.json()).toEqual({ ok: true, data: { visit: { id: "pv1" } } });
    expect(m.record).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org1", userId: "u1" }));
  });

  it("passes the refusal and its status through", async () => {
    m.record.mockResolvedValue({ ok: false, status: 403, error: "host_not_registered" });
    const response = await post("{}");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, error: "host_not_registered" });
  });

  it("refuses an oversized report", async () => {
    expect((await post("x".repeat(70_000))).status).toBe(413);
    expect(m.record).not.toHaveBeenCalled();
  });
});
