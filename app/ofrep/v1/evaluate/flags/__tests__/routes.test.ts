import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ auth: vi.fn(), served: vi.fn() }));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/flags/v19/flagStore", () => ({ readServedFlags: m.served }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: vi.fn() }));

import { POST as bulk } from "../route";
import { POST as one } from "../[key]/route";

const flags = { environmentId: "env_p", flags: [
  { key: "new-checkout", type: "boolean", variants: { on: true, off: false }, version: 4, state: { enabled: true, onVariant: "on", offVariant: "off", rolloutPercent: 100 } },
  { key: "beta", type: "boolean", variants: { on: true, off: false }, version: 2, state: { enabled: true, onVariant: "on", offVariant: "off", rolloutPercent: 20 } },
] };
const req = (path: string, body: unknown, headers: Record<string, string> = {}) => new NextRequest(`https://visionxixlabs.com${path}`, { method: "POST", body: JSON.stringify(body), headers: { authorization: "Bearer vxl_test", "x-v19-environment": "production", ...headers } });
const params = (key: string) => ({ params: Promise.resolve({ key }) });

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "org_a", apiKeyId: "k1", scopes: ["flags:read"], env: "live" });
  m.served.mockResolvedValue(flags);
});

describe("OFREP endpoints for V19 Flags", () => {
  it("evaluates one flag with the flags:read scope", async () => {
    const res = await one(req("/ofrep/v1/evaluate/flags/new-checkout", { context: { targetingKey: "u1" } }), params("new-checkout"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ key: "new-checkout", value: true, reason: "STATIC", variant: "on", metadata: { flagType: "boolean", version: 4 } });
    expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "flags:read" }));
    expect(m.served).toHaveBeenCalledWith("org_a", "production");
  });

  it("accepts the key in X-API-Key, as OFREP providers may send it", async () => {
    const r = new NextRequest("https://visionxixlabs.com/ofrep/v1/evaluate/flags/new-checkout", { method: "POST", body: "{}", headers: { "x-api-key": "vxl_test", "x-v19-environment": "production" } });
    expect((await one(r, params("new-checkout"))).status).toBe(200);
    expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ authorizationHeader: "Bearer vxl_test" }));
  });

  it("answers OFREP errors: unknown flag 404, missing targeting key 400, no environment 400, bad key 401", async () => {
    expect((await one(req("/ofrep/v1/evaluate/flags/nope", { context: {} }), params("nope"))).status).toBe(404);
    const split = await one(req("/ofrep/v1/evaluate/flags/beta", { context: {} }), params("beta"));
    expect(split.status).toBe(400);
    expect(await split.json()).toMatchObject({ key: "beta", errorCode: "TARGETING_KEY_MISSING" });
    const noEnv = new NextRequest("https://visionxixlabs.com/ofrep/v1/evaluate/flags/beta", { method: "POST", body: "{}", headers: { authorization: "Bearer x" } });
    expect(await (await one(noEnv, params("beta"))).json()).toMatchObject({ errorCode: "INVALID_CONTEXT" });
    m.auth.mockResolvedValueOnce({ ok: false, reason: "invalid_key", httpStatus: 401 });
    expect((await one(req("/ofrep/v1/evaluate/flags/beta", {}), params("beta"))).status).toBe(401);
  });

  it("evaluates every flag with an ETag and answers 304 when nothing changed", async () => {
    const res = await bulk(req("/ofrep/v1/evaluate/flags", { context: { targetingKey: "u1" } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.flags).toHaveLength(2);
    expect(body.flags[0]).toMatchObject({ key: "new-checkout", value: true });
    const etag = res.headers.get("etag")!;
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const again = await bulk(req("/ofrep/v1/evaluate/flags", { context: { targetingKey: "u1" } }, { "if-none-match": etag }));
    expect(again.status).toBe(304);
  });

  it("says when flags can't be read, so the SDK uses its code default", async () => {
    m.served.mockResolvedValueOnce(undefined);
    expect((await one(req("/ofrep/v1/evaluate/flags/beta", {}), params("beta"))).status).toBe(500);
  });
});
