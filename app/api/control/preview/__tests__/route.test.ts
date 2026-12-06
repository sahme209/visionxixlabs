// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), authorized: vi.fn(), sameOrigin: vi.fn(), policy: vi.fn(), targets: vi.fn(), visits: vi.fn(), save: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/axiom/workspaceAuthority", () => ({ authorizedForOrganization: m.authorized }));
vi.mock("@/lib/preview/previewStore", () => ({ readPreviewPolicy: m.policy, listPreviewTargets: m.targets, listPreviewVisits: m.visits, savePreviewPolicy: m.save }));

import { GET, PUT } from "../route";

const put = (body: unknown) => PUT(new NextRequest("http://x/api/control/preview", { method: "PUT", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ user: { id: "u1" } });
  m.sameOrigin.mockReturnValue(true);
  m.authorized.mockResolvedValue(true);
  m.policy.mockResolvedValue({ enabled: true, addedHosts: [] });
  m.targets.mockResolvedValue([]);
  m.visits.mockResolvedValue([]);
});

describe("/api/control/preview", () => {
  it("shows the setting to a member and says whether they can change it", async () => {
    m.authorized.mockImplementation(async (_user: string, _org: unknown, admin?: boolean) => !admin);
    const response = await GET(new NextRequest("http://x/api/control/preview?organizationId=org1"));
    expect((await response.json()).data).toMatchObject({ policy: { enabled: true }, canManage: false });
  });

  it("refuses people outside the workspace and people who are not signed in", async () => {
    m.authorized.mockResolvedValue(false);
    expect((await GET(new NextRequest("http://x/api/control/preview?organizationId=org2"))).status).toBe(403);
    m.session.mockResolvedValue(null);
    expect((await GET(new NextRequest("http://x/api/control/preview?organizationId=org1"))).status).toBe(401);
  });

  it("lets only owners and admins change it", async () => {
    m.authorized.mockImplementation(async (_user: string, _org: unknown, admin?: boolean) => !admin);
    expect((await put({ organizationId: "org1", enabled: false, addedHosts: [] })).status).toBe(403);
    expect(m.save).not.toHaveBeenCalled();
    expect(m.authorized).toHaveBeenCalledWith("u1", "org1", true);
  });

  it("refuses a change sent from another site", async () => {
    m.sameOrigin.mockReturnValue(false);
    expect((await put({ organizationId: "org1", enabled: false, addedHosts: [] })).status).toBe(403);
    expect(m.save).not.toHaveBeenCalled();
  });

  it("saves for an admin and names a refused host", async () => {
    m.save.mockResolvedValue({ ok: true, policy: { enabled: false, addedHosts: ["qa.acme.com"] } });
    expect(await (await put({ organizationId: "org1", enabled: false, addedHosts: ["qa.acme.com"] })).json()).toEqual({ ok: true, data: { policy: { enabled: false, addedHosts: ["qa.acme.com"] } } });
    m.save.mockResolvedValue({ ok: false, status: 400, error: "host_invalid", host: "10.0.0.1" });
    const refused = await put({ organizationId: "org1", enabled: true, addedHosts: ["10.0.0.1"] });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ ok: false, error: "host_invalid", host: "10.0.0.1" });
  });
});
