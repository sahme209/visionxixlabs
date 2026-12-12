// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  session: vi.fn(), owner: vi.fn(), provider: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })),
  preview: vi.fn(), audit: vi.fn(async () => true), signOut: vi.fn(async () => 2),
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/identity/ssoEnforcementSignOut", () => ({ signOutDesktopsForEnforcement: m.signOut }));
vi.mock("@/lib/iam/companySignInFacts", () => ({ readEnforcementPreview: m.preview }));
vi.mock("@/lib/db", () => ({ prisma: { orgMembership: { findFirst: m.owner }, tenantIdentityProvider: { findFirst: m.provider, updateMany: m.updateMany } } }));
import { GET, PUT } from "../route";

const params = { params: Promise.resolve({ id: "idp1" }) };
const put = (body: unknown) => new NextRequest("http://localhost/api/desktop/identity-providers/idp1/enforcement", { method: "PUT", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  m.session.mockResolvedValue({ organizationId: "o", userId: "u" });
  m.owner.mockResolvedValue({ id: "mem" });
  m.provider.mockResolvedValue({ status: "active", revokedAt: null, verifiedDomains: ["acme.com"], enforceSso: false });
  m.preview.mockResolvedValue({ wouldBeStopped: [], notSeen: [] });
});

it("requires company sign-in at once when nobody signed in another way", async () => {
  const r = await PUT(put({ enforceSso: true }), params);
  expect(r.status).toBe(200);
  expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "idp1", organizationId: "o" }, data: { enforceSso: true } });
});

it("asks for confirmation when it would stop someone, then goes ahead", async () => {
  m.preview.mockResolvedValue({ wouldBeStopped: [{ email: "lee@acme.com", methods: ["a password"] }], notSeen: [] });
  const r = await PUT(put({ enforceSso: true }), params);
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ error: "would_stop_recent_sign_ins", people: [{ email: "lee@acme.com" }] });
  expect(m.updateMany).not.toHaveBeenCalled();
  expect((await PUT(put({ enforceSso: true, confirm: true }), params)).status).toBe(200);
});

it("treats unreadable sign-ins or members as needing confirmation", async () => {
  m.preview.mockResolvedValue({ wouldBeStopped: null, notSeen: [] });
  expect((await PUT(put({ enforceSso: true }), params)).status).toBe(409);
  m.preview.mockResolvedValue(null);
  const r = await PUT(put({ enforceSso: true }), params);
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ people: null });
});

it("turning it off needs no check", async () => {
  expect((await PUT(put({ enforceSso: false }), params)).status).toBe(200);
  expect(m.preview).not.toHaveBeenCalled();
});

it("GET returns the preview for this workspace's provider only", async () => {
  m.preview.mockResolvedValue({ wouldBeStopped: [{ email: "lee@acme.com", methods: ["Google"] }], notSeen: ["kim@acme.com"] });
  const r = await GET(new NextRequest("http://localhost/x"), params);
  expect(await r.json()).toEqual({ ok: true, data: { enforceSso: false, wouldBeStopped: [{ email: "lee@acme.com", methods: ["Google"] }], notSeen: ["kim@acme.com"] } });
  expect(m.provider).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "idp1", organizationId: "o" } }));
  m.provider.mockResolvedValue(null);
  expect((await GET(new NextRequest("http://localhost/x"), params)).status).toBe(404);
  m.session.mockResolvedValue(null);
  expect((await GET(new NextRequest("http://localhost/x"), params)).status).toBe(401);
});
