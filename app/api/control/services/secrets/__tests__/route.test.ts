import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: { isAuthenticated: true, organizationId: "org1", userId: "u1", email: "a@example.test", roles: ["owner"] as string[] },
  env: vi.fn(), find: vi.fn(), findFirst: vi.fn(), count: vi.fn(), upsert: vi.fn(), del: vi.fn(), audit: vi.fn(), encrypt: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/auth/platformAdmin", () => ({ isAdminOrOwner: ({ roles }: { roles: string[] }) => roles.includes("owner") || roles.includes("admin") }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/security/customerKeyServer", () => ({ encryptSecretValue: async (_org: string, v: string, ctx: string) => m.encrypt(v, ctx) }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, releaseSecret: { findUnique: m.find, findFirst: m.findFirst, count: m.count, upsert: m.upsert, deleteMany: m.del } } }));

const post = (fields: Record<string, string>) => new NextRequest("https://visionxixlabs.com/api/control/services/secrets", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
const result = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("secret");

beforeEach(() => {
  // The direct form is the V19_SECRETS=off path; with V19 Secrets on, changes go through the Secrets page.
  process.env.V19_SECRETS = "off";
  m.ctx.roles = ["owner"];
  m.env.mockResolvedValue({ id: "prod" });
  m.find.mockResolvedValue(null);
  m.count.mockResolvedValue(0);
  m.upsert.mockResolvedValue({});
  m.del.mockResolvedValue({ count: 1 });
  m.audit.mockResolvedValue(undefined);
  m.encrypt.mockImplementation((v: string, ctx: string) => `enc(${v.length})@${ctx}`);
});
afterEach(() => { vi.resetAllMocks(); delete process.env.V19_SECRETS; });

describe("POST /api/control/services/secrets", () => {
  it("changes nothing while V19 Secrets is on and points at the Secrets page", async () => {
    delete process.env.V19_SECRETS;
    const { POST } = await import("../route");
    expect(result(await POST(post({ action: "set", name: "db-password", value: "hunter2" })))).toBe("moved");
    expect(m.encrypt).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("encrypts the value bound to workspace, name and environment, and never audits it", async () => {
    const { POST } = await import("../route");
    const res = await POST(post({ action: "set", name: "db-password", environmentId: "prod", value: "hunter2" }));
    expect(result(res)).toBe("saved");
    expect(new URL(res.headers.get("location")!).hash).toBe("#secrets");
    expect(m.encrypt).toHaveBeenCalledWith("hunter2", "release-secret:org1:db-password:prod");
    expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ organizationId: "org1", name: "db-password", environmentId: "prod", ciphertext: "enc(7)@release-secret:org1:db-password:prod" }) }));
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain("hunter2");
  });
  it("accepts a name in the UPPER_CASE style of its variable and saves it in lowercase", async () => {
    const { POST } = await import("../route");
    expect(result(await POST(post({ action: "set", name: "DB_PASSWORD", value: "x" })))).toBe("saved");
    expect(m.encrypt).toHaveBeenCalledWith("x", "release-secret:org1:db_password:*");
    expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ name: "db_password" }) }));
  });
  it("refuses bad names, other workspaces' environments, the limit and non-admins", async () => {
    const { POST } = await import("../route");
    expect(result(await POST(post({ action: "set", name: "Bad Name", value: "x" })))).toBe("invalid_name");
    m.env.mockResolvedValueOnce(null);
    expect(result(await POST(post({ action: "set", name: "db", environmentId: "other", value: "x" })))).toBe("not_found");
    m.count.mockResolvedValueOnce(200);
    expect(result(await POST(post({ action: "set", name: "db", value: "x" })))).toBe("limit");
    expect(m.upsert).not.toHaveBeenCalled();
    m.ctx.roles = ["operator"];
    expect((await POST(post({ action: "set", name: "db", value: "x" }))).status).toBe(403);
  });
  it("deletes only the workspace's own secret", async () => {
    const { POST } = await import("../route");
    m.findFirst.mockResolvedValueOnce({ id: "s1", name: "db", environmentId: "" });
    expect(result(await POST(post({ action: "delete", id: "s1" })))).toBe("deleted");
    expect(m.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "s1", organizationId: "org1" } }));
    expect(m.del).toHaveBeenCalledWith({ where: { id: "s1", organizationId: "org1" } });
    m.findFirst.mockResolvedValueOnce(null);
    expect(result(await POST(post({ action: "delete", id: "s9" })))).toBe("not_found");
  });
});
