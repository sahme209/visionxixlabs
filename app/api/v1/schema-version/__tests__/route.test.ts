import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: m.query } }));
import { GET } from "../route";
const req = () => new NextRequest("http://localhost/api/v1/schema-version", { headers: { authorization: "Bearer k" } });

describe("GET /api/v1/schema-version", () => {
  it("returns the latest applied migration to an authenticated key", async () => {
    m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "k" });
    m.query.mockResolvedValue([{ migration_name: "20261130170000_add_workflow_deployment_target" }]);
    expect(await (await GET(req())).json()).toEqual({ ok: true, latestMigration: "20261130170000_add_workflow_deployment_target" });
    expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "checks:report" }));
  });
  it("refuses without a key and reports an outage as 503", async () => {
    m.auth.mockResolvedValueOnce({ ok: false, reason: "missing_api_key", httpStatus: 401 });
    expect((await GET(req())).status).toBe(401);
    m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "k" });
    m.query.mockRejectedValueOnce(new Error("db"));
    expect((await GET(req())).status).toBe(503);
  });
});
