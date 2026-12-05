import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(async (): Promise<Record<string, unknown>> => ({ isAuthenticated: true, organizationId: "o", userId: "u1", roles: ["member"], displayName: "Sam" })),
  exportRecord: vi.fn(async (): Promise<unknown> => ({ ok: true, record: { json: "{\"a\":1}", markdown: "# Change record", digest: "d".repeat(64), fileName: "change-record-acme-api-pr7-bbbbbbb" } })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/integrations/forgejo/forgejoWorkspace", () => ({ exportChangeRecord: m.exportRecord }));

import { GET } from "../evidence/route";

const req = (query: string) => new NextRequest(`https://visionxixlabs.com/api/dashboard/forgejo-code/evidence?${query}`);
beforeEach(() => { vi.clearAllMocks(); });

describe("GET /api/dashboard/forgejo-code/evidence", () => {
  it("downloads the Markdown record with its digest and logs who asked", async () => {
    const response = await GET(req("repository=acme/api&number=7"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="change-record-acme-api-pr7-bbbbbbb.md"');
    expect(response.headers.get("x-v19-record-digest")).toBe("d".repeat(64));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("# Change record");
    expect(m.exportRecord).toHaveBeenCalledWith({ organizationId: "o", userId: "u1", userName: "Sam", owner: "acme", name: "api", number: 7 });
  });
  it("serves JSON when asked", async () => {
    const response = await GET(req("repository=acme/api&number=7&format=json"));
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).toBe("{\"a\":1}");
  });
  it("serves the signed record as one file holding the exact JSON and its signature", async () => {
    const signature = { alg: "Ed25519", keyId: "1".repeat(16), publicKey: "pk", value: "sig" };
    m.exportRecord.mockResolvedValueOnce({ ok: true, record: { json: "{\"a\":1}", markdown: "#", digest: "d".repeat(64), fileName: "change-record-x", signature } });
    const response = await GET(req("repository=acme/api&number=7&format=signed"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="change-record-x.signed.json"');
    expect(response.headers.get("x-v19-record-signature")).toBe("sig");
    expect(JSON.parse(await response.text())).toEqual({ format: "v19.signed_change_record", sha256: "d".repeat(64), signature, record: "{\"a\":1}" });
  });
  it("says so when the server can't sign", async () => {
    const response = await GET(req("repository=acme/api&number=7&format=signed"));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, error: "signing_key_not_set" });
  });
  it("needs a session, a valid repository and number, and maps errors", async () => {
    m.ctx.mockResolvedValueOnce({ isAuthenticated: false });
    expect((await GET(req("repository=acme/api&number=7"))).status).toBe(401);
    expect((await GET(req("repository=acme&number=7"))).status).toBe(400);
    expect((await GET(req("repository=acme/api&number=0"))).status).toBe(400);
    m.exportRecord.mockResolvedValueOnce({ ok: false, error: "pull_request_not_found" });
    expect((await GET(req("repository=acme/api&number=99"))).status).toBe(404);
  });
});
