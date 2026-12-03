// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/agentGateway/gatewayService", () => ({ getGatewayRequest: m.get }));
import { GET } from "../route";

const call = () => GET(new NextRequest("http://localhost/x", { headers: { authorization: "Bearer k" } }), { params: Promise.resolve({ id: "req_1" }) });
const ok = { ok: true, apiKeyId: "key1", organizationId: "org1", scopes: [], env: "live" };
const missing = (scope: string) => ({ ok: false, reason: "missing_scope", requiredScope: scope, httpStatus: 403 });

beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue({ id: "req_1", status: "approved", mayProceed: true });
});

describe("GET /api/v1/governance/requests/[id]", () => {
  it("reads with governance:read", async () => {
    m.auth.mockResolvedValueOnce(ok);
    expect((await call()).status).toBe(200);
    expect(m.auth).toHaveBeenCalledTimes(1);
    expect(m.get).toHaveBeenCalledWith({ organizationId: "org1", apiKeyId: "key1" }, "req_1");
  });
  it("lets a key that may ask for approvals read the decision on its own request", async () => {
    m.auth.mockResolvedValueOnce(missing("governance:read")).mockResolvedValueOnce(ok);
    const r = await call();
    expect(r.status).toBe(200);
    expect(m.auth.mock.calls[1][0]).toMatchObject({ requiredScope: "governance:request" });
    expect(m.get).toHaveBeenCalledWith({ organizationId: "org1", apiKeyId: "key1" }, "req_1");
  });
  it("refuses a key with neither scope, and does not retry other refusals", async () => {
    m.auth.mockResolvedValueOnce(missing("governance:read")).mockResolvedValueOnce(missing("governance:request"));
    expect((await call()).status).toBe(403);
    m.auth.mockReset().mockResolvedValueOnce({ ok: false, reason: "token_revoked", httpStatus: 401 });
    expect((await call()).status).toBe(401);
    expect(m.auth).toHaveBeenCalledTimes(1);
    expect(m.get).not.toHaveBeenCalled();
  });
});
