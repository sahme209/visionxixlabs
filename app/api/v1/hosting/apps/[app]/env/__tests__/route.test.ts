// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  owner: vi.fn(async (): Promise<unknown> => ({ userId: "u1", role: "admin" })),
  change: vi.fn(async (): Promise<unknown> => ({ ok: true, app: { id: "app1", name: "Web", slug: "web" }, key: "FEATURE_X", environment: { id: "env-prod", name: "Production", slug: "production" }, change: "added", message: "Added FEATURE_X in Production. It applies from the next deploy." })),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/hosting/hostingApiStore", () => ({ changeHostingVariable: m.change, hostingEnvVariables: vi.fn() }));
import { DELETE, POST } from "../route";

const params = { params: Promise.resolve({ app: "web" }) };
const post = (body: unknown) => POST(new NextRequest("https://visionxixlabs.com/api/v1/hosting/apps/web/env", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(body) }), params);
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "key1", scopes: ["hosting:variables"] }); });

it("adds a variable as the key's owner and never echoes the value", async () => {
  const res = await post({ key: "FEATURE_X", value: "s3cr3t-ish", environment: "production" });
  expect(res.status).toBe(200);
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "hosting:variables" }));
  expect(m.change).toHaveBeenCalledWith("o", { userId: "u1", apiKeyId: "key1" }, "web", { action: "set", key: "FEATURE_X", value: "s3cr3t-ish", environment: "production", plain: false });
  expect(await res.text()).not.toContain("s3cr3t-ish");
});

it("refuses keys of members who may not change app variables, and asks for an environment", async () => {
  m.owner.mockResolvedValueOnce({ userId: "u2", role: "member" });
  expect((await post({ key: "A", value: "1", environment: "*" })).status).toBe(403);
  m.owner.mockResolvedValueOnce(null);
  expect((await post({ key: "A", value: "1", environment: "*" })).status).toBe(403);
  expect(await (await post({ key: "A", value: "1" })).json()).toMatchObject({ error: "environment_required" });
  expect(m.change).not.toHaveBeenCalled();
});

it("explains a held-back credential and removes by query", async () => {
  m.change.mockResolvedValueOnce({ ok: false, error: "looks_like_secret", key: "DB_PASSWORD" });
  const held = await post({ key: "DB_PASSWORD", value: "x", environment: "*" });
  expect(held.status).toBe(422);
  expect(await held.json()).toMatchObject({ error: "looks_like_secret", message: expect.stringContaining("V19 Secrets") });
  const res = await DELETE(new NextRequest("https://visionxixlabs.com/api/v1/hosting/apps/web/env?key=FEATURE_X&environment=production", { method: "DELETE", headers: { authorization: "Bearer k" } }), params);
  expect(res.status).toBe(200);
  expect(m.change).toHaveBeenLastCalledWith("o", { userId: "u1", apiKeyId: "key1" }, "web", { action: "remove", key: "FEATURE_X", environment: "production" });
});
