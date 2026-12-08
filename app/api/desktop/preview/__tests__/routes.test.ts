// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), policy: vi.fn(), targets: vi.fn(), visits: vi.fn(), record: vi.fn(), shot: vi.fn(), readShot: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/preview/previewStore", () => ({ readPreviewPolicy: m.policy, listPreviewTargets: m.targets, listPreviewVisits: m.visits, recordPreviewVisit: m.record, recordPreviewScreenshot: m.shot, readPreviewScreenshot: m.readShot }));

import { GET } from "../route";
import { POST } from "../visits/route";
import { POST as POST_SHOT } from "../visits/[id]/screenshots/route";
import { GET as GET_SHOT } from "../visits/[id]/screenshots/[position]/route";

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

describe("pictures kept with a visit", () => {
  const upload = (id: string, body: string) => POST_SHOT(new NextRequest(`http://x/api/desktop/preview/visits/${id}/screenshots`, { method: "POST", body }), { params: Promise.resolve({ id }) });
  const read = (id: string, position: string) => GET_SHOT(new NextRequest(`http://x/api/desktop/preview/visits/${id}/screenshots/${position}`), { params: Promise.resolve({ id, position }) });

  it("need a signed-in desktop session to file or read", async () => {
    m.session.mockResolvedValue(null);
    expect((await upload("pv1", "{}")).status).toBe(401);
    expect((await read("pv1", "1")).status).toBe(401);
    expect(m.shot).not.toHaveBeenCalled();
    expect(m.readShot).not.toHaveBeenCalled();
  });

  it("are filed for the session's own workspace and person, and refusals pass through", async () => {
    m.shot.mockResolvedValue({ ok: true, screenshot: { position: 1 } });
    const response = await upload("pv1", JSON.stringify({ path: "/", dataBase64: "AAAA" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(m.shot).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", visitId: "pv1", body: { path: "/", dataBase64: "AAAA" } });
    m.shot.mockResolvedValue({ ok: false, status: 403, error: "screenshots_off" });
    expect(await (await upload("pv1", "{}")).json()).toEqual({ ok: false, error: "screenshots_off" });
  });

  it("refuse an oversized upload and a made-up visit id before touching the store", async () => {
    expect((await upload("pv1", "x".repeat(600 * 1024))).status).toBe(413);
    expect((await upload("../other", "{}")).status).toBe(404);
    expect(m.shot).not.toHaveBeenCalled();
  });

  it("are read from the session's workspace only, by position", async () => {
    m.readShot.mockResolvedValue({ data: new Uint8Array([0xff, 0xd8, 0xff]), sha256: "f".repeat(64), path: "/orders" });
    const response = await read("pv1", "2");
    expect(await response.json()).toEqual({ ok: true, data: { dataBase64: "/9j/", sha256: "f".repeat(64), path: "/orders" } });
    expect(m.readShot).toHaveBeenCalledWith("org1", "pv1", 2);
    expect((await read("pv1", "0")).status).toBe(404);
    expect((await read("pv1", "12")).status).toBe(404);
    m.readShot.mockResolvedValue(null);
    expect((await read("pv1", "1")).status).toBe(404);
  });

  it("tell the desktop whether the workspace keeps pictures, and never while the window is off", async () => {
    m.policy.mockResolvedValue({ enabled: true, addedHosts: [], screenshots: true });
    expect((await (await GET(new NextRequest("http://x/api/desktop/preview"))).json()).data.screenshots).toBe(true);
    m.policy.mockResolvedValue({ enabled: false, addedHosts: [], screenshots: true });
    expect((await (await GET(new NextRequest("http://x/api/desktop/preview"))).json()).data.screenshots).toBe(false);
  });
});
