import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  auth: vi.fn(async (): Promise<unknown> => ({ ok: true, apiKeyId: "k1", organizationId: "org1", scopes: ["secrets:read"], env: "live" })),
  execution: vi.fn(async (): Promise<unknown> => null),
  secrets: vi.fn(async (): Promise<unknown[]> => []),
  touch: vi.fn(async () => ({ count: 1 })),
  audit: vi.fn(async () => undefined),
  resolve: vi.fn(async () => [] as Array<{ key: string; value: string }>),
}));
vi.mock("@/lib/changes/apiAuth", () => ({ changeApiAuth: m.auth, noStore: { "Cache-Control": "no-store" } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/releaseops/deploymentConfigSnapshot", async (orig) => ({ ...(await orig<typeof import("@/lib/releaseops/deploymentConfigSnapshot")>()), resolveDeploymentVariables: m.resolve }));
vi.mock("@/lib/security/credentialVault", () => ({ decryptScopedCredential: (c: string, ctx: string) => `${c}|${ctx}` }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { findFirst: m.execution }, releaseSecret: { findMany: m.secrets, updateMany: m.touch } } }));

const get = (id = "exec_1") => import("../route").then(({ GET }) => GET(new NextRequest(`https://v19.test/api/v1/deployments/${id}/secrets`), { params: Promise.resolve({ id }) }));
const running = { id: "exec_1", environmentId: "prod", status: "in_progress", createdAt: new Date(), configSnapshot: [["DB_PASSWORD", "secret://v19/db"], ["API", "https://x"], ["MISSING", "secret://v19/gone"]] };

describe("GET /api/v1/deployments/{id}/secrets", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("returns only the secrets this deployment's recorded variables point at, environment first, and audits names", async () => {
    m.execution.mockResolvedValueOnce(running);
    m.secrets.mockResolvedValueOnce([{ id: "s1", name: "db", environmentId: "", ciphertext: "all" }, { id: "s2", name: "db", environmentId: "prod", ciphertext: "prod" }]);
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ id: "exec_1", secrets: { db: "prod|release-secret:org1:db:prod" }, missing: ["gone"] });
    expect(m.secrets).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org1", name: { in: ["db", "gone"] }, environmentId: { in: ["", "prod"] } } }));
    expect(m.execution).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "exec_1", organizationId: "org1" } }));
    const audit = (m.audit.mock.calls[0] as unknown[])[1] as { kind: string; summary: string };
    expect(audit.kind).toBe("release.secrets_read");
    expect(audit.summary).not.toContain("prod|");
    expect(m.resolve).not.toHaveBeenCalled();
  });
  it("refuses finished deployments, wildcard keys and unknown deployments", async () => {
    m.execution.mockResolvedValueOnce({ ...running, status: "completed" });
    expect((await get()).status).toBe(409);
    m.auth.mockResolvedValueOnce({ ok: true, apiKeyId: "k1", organizationId: "org1", scopes: ["*"], env: "live" });
    expect((await get()).status).toBe(403);
    expect((await get()).status).toBe(404);
    m.auth.mockResolvedValueOnce(NextResponse.json({ ok: false }, { status: 401 }));
    expect((await get()).status).toBe(401);
    expect(m.secrets).not.toHaveBeenCalled();
  });
  it("fails closed when the store can't be read", async () => {
    m.execution.mockRejectedValueOnce(new Error("db"));
    expect((await get()).status).toBe(503);
  });
});
