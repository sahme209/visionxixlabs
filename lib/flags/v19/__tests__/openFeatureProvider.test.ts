import { describe, expect, it, vi } from "vitest";
import { V19FlagsProvider } from "../../../../sdk/typescript/visionxixlabs";

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("V19FlagsProvider (OpenFeature)", () => {
  it("evaluates through OFREP with the key and environment", async () => {
    const fetch = reply(200, { key: "new-checkout", value: true, variant: "on", reason: "SPLIT", metadata: { version: 2 } });
    const p = new V19FlagsProvider({ apiKey: "vxl_k", environment: "production", baseUrl: "https://v19.test/", fetch });
    expect(await p.resolveBooleanEvaluation("new-checkout", false, { targetingKey: "u1" })).toEqual({ value: true, variant: "on", reason: "SPLIT", flagMetadata: { version: 2 } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://v19.test/ofrep/v1/evaluate/flags/new-checkout");
    expect(init.headers).toMatchObject({ Authorization: "Bearer vxl_k", "X-V19-Environment": "production" });
    expect(JSON.parse(String(init.body))).toEqual({ context: { targetingKey: "u1" } });
  });

  it("returns the code default with the OpenFeature error code on any failure", async () => {
    const missing = new V19FlagsProvider({ apiKey: "k", environment: "production", fetch: reply(400, { key: "beta", errorCode: "TARGETING_KEY_MISSING", errorDetails: "send a targetingKey" }) });
    expect(await missing.resolveBooleanEvaluation("beta", false, {})).toMatchObject({ value: false, reason: "ERROR", errorCode: "TARGETING_KEY_MISSING" });
    const wrongType = new V19FlagsProvider({ apiKey: "k", environment: "production", fetch: reply(200, { key: "beta", value: true, variant: "on", reason: "STATIC" }) });
    expect(await wrongType.resolveStringEvaluation("beta", "x", {})).toMatchObject({ value: "x", errorCode: "TYPE_MISMATCH" });
    const down = new V19FlagsProvider({ apiKey: "k", environment: "production", fetch: vi.fn(async () => { throw new Error("offline"); }) });
    expect(await down.resolveNumberEvaluation("limit", 5, {})).toMatchObject({ value: 5, errorCode: "GENERAL" });
  });
});
