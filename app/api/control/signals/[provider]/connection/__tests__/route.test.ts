// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const io = vi.hoisted(() => ({ ctx: vi.fn(), sameOrigin: vi.fn(() => true), find: vi.fn(), updateMany: vi.fn(), create: vi.fn(), audit: vi.fn(), probe: vi.fn(), parse: vi.fn(), enrollment: vi.fn(async () => [] as unknown[]) }));
vi.mock("@/lib/db", () => ({ prisma: {
  tenantIntegrationConnection: { findUnique: io.find },
  durableAgentWorkflow: { findMany: io.enrollment },
  $transaction: async (fn: (tx: unknown) => unknown) => fn({ tenantIntegrationConnection: { updateMany: io.updateMany, create: io.create } }),
} }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: io.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: io.sameOrigin }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: io.audit }));
vi.mock("@/lib/security/credentialVault", () => ({ encryptScopedCredential: (plain: string, ctx: string) => `enc(${ctx})[${plain}]` }));
vi.mock("@/lib/security/customerKeyServer", async () => {
  const vault = await import("@/lib/security/credentialVault");
  return { encryptSecretValue: async (_o: string, v: string, c: string) => vault.encryptScopedCredential(v, c), decryptSecretValue: async (_o: string, v: string, c: string) => vault.decryptScopedCredential(v, c) };
});
vi.mock("@/lib/integrations/signals/signalProviders", async (orig) => {
  const real = await orig<typeof import("@/lib/integrations/signals/signalProviders")>();
  return { ...real, SIGNAL_DESCRIPTORS: { ...real.SIGNAL_DESCRIPTORS, datadog: { label: "Datadog", parse: io.parse, probe: io.probe } } };
});
import { DELETE, GET, PUT } from "../route";

const ADMIN = { isAuthenticated: true, organizationId: "org", userId: "user", roles: ["admin"] };
const MEMBER = { ...ADMIN, roles: ["operator"] };
const ctx = (provider = "datadog") => ({ params: Promise.resolve({ provider }) });
const req = (method: string, body?: unknown) => new NextRequest("https://example.test/api", { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const ROW = { id: "conn", organizationId: "org", provider: "datadog", status: "active", updatedAt: new Date("2026-11-08T00:00:00Z"), encryptedCredential: "secret-envelope", revokedAt: null, scopesJson: { site: "datadoghq.eu", inventoryCount: 3 }, lastValidatedAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  io.ctx.mockResolvedValue(ADMIN);
  io.parse.mockResolvedValue({ settings: { site: "datadoghq.eu" }, secret: { apiKey: "k1", appKey: "k2" } });
  io.probe.mockResolvedValue(4);
  io.updateMany.mockResolvedValue({ count: 1 });
});

describe("cockpit release-signal connection route", () => {
  it("shows members the safe state and whether they can manage it, never the credential", async () => {
    io.find.mockResolvedValue(ROW);
    io.ctx.mockResolvedValue(MEMBER);
    const body = await (await GET(req("GET"), ctx())).json();
    expect(body).toMatchObject({ ok: true, canManage: false, data: { connected: true, settings: { site: "datadoghq.eu" }, inventoryCount: 3 } });
    expect(JSON.stringify(body)).not.toContain("secret-envelope");
    expect((await GET(req("GET"), ctx("prefect"))).status).toBe(404);
  });

  it("admins connect with one validating read; the secret is stored encrypted and audited as from the cockpit", async () => {
    io.find.mockResolvedValue(null);
    const res = await PUT(req("PUT", { site: "datadoghq.eu" }), ctx());
    expect(res.status).toBe(200);
    expect(io.probe).toHaveBeenCalledTimes(1);
    expect(io.create.mock.calls[0][0].data.encryptedCredential).toMatch(/^enc\(tenant-integration-credential-v1:org:datadog:/);
    expect(io.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "datadog.connection.validated", summary: "Validated read-only Datadog connection from cockpit" }));
    expect(JSON.stringify(await res.json())).not.toContain("k1");
  });

  it("refuses members, cross-origin writes and an admin who lost the role mid-connect", async () => {
    io.ctx.mockResolvedValue(MEMBER);
    expect((await PUT(req("PUT", {}), ctx())).status).toBe(403);
    expect((await DELETE(req("DELETE"), ctx())).status).toBe(403);
    io.ctx.mockResolvedValue(ADMIN);
    io.sameOrigin.mockReturnValueOnce(false);
    expect((await PUT(req("PUT", {}), ctx())).status).toBe(403);
    expect(io.probe).not.toHaveBeenCalled();
    io.find.mockResolvedValue(null);
    io.ctx.mockResolvedValueOnce(ADMIN).mockResolvedValue(MEMBER);
    expect((await PUT(req("PUT", {}), ctx())).status).toBe(409);
    expect(io.create).not.toHaveBeenCalled();
  });

  it("admins disconnect, scoped to the observed row", async () => {
    io.find.mockResolvedValue(ROW);
    expect((await DELETE(req("DELETE"), ctx())).status).toBe(200);
    expect(io.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ id: "conn", organizationId: "org" }), data: expect.objectContaining({ status: "revoked" }) });
    expect(io.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "datadog.connection.revoked" }));
  });
});
