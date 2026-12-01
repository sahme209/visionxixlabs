// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  owner: vi.fn(async (): Promise<{ userId: string; role: string } | null | undefined> => ({ userId: "u1", role: "operator" })),
  removed: { removed: [] as string[] } as { removed: string[] } | "unavailable",
  key: { revokedAt: null as Date | null, expiresAt: null as Date | null, scopes: ["deploy:request"] as unknown },
  enrolled: vi.fn(async () => undefined),
  token: vi.fn(async () => ({ ok: true as const, token: "ghs_x" })),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/apiKeyOwner", () => ({ resolveApiKeyOwner: m.owner }));
vi.mock("@/lib/desktop/customRoleRestrictionReader", () => ({ createCustomRoleRestrictionReader: () => async () => m.removed }));
vi.mock("@/lib/governance/intelligence/enrollmentMetadata", () => ({ assertNoGovernanceEnrollmentForMutation: m.enrolled }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token }));
vi.mock("@/lib/db", () => ({ prisma: { apiKey: { findFirst: vi.fn(async () => m.key) } } }));

import { createApiKeyGithubWriteGuard, hasExplicitDeployScope, resolveApiKeyDeployActor } from "../apiKeyDeployAuthority";

const installation = { gitHubInstallation: { findFirst: vi.fn(async () => ({ id: "inst1", githubInstallationId: "42", updatedAt: new Date("2026-11-01T00:00:00Z"), revokedAt: null, suspendedAt: null })) } };
const guard = (profile: "deployment_dispatch" | "production_bypass_dispatch" = "deployment_dispatch") => createApiKeyGithubWriteGuard(new NextRequest("http://localhost/api/v1/deployments", { method: "POST" }), { organizationId: "o", apiKeyId: "k", userId: "u1" }, installation as never, profile);

beforeEach(() => { vi.clearAllMocks(); m.removed = { removed: [] }; m.key = { revokedAt: null, expiresAt: null, scopes: ["deploy:request"] }; });

describe("resolveApiKeyDeployActor", () => {
  it("deploys as the key's owner, never with the emergency bypass", async () => {
    m.owner.mockResolvedValueOnce({ userId: "u1", role: "owner" });
    const r = await resolveApiKeyDeployActor("o", "k");
    expect(r).toMatchObject({ ok: true, actor: { userId: "u1", via: "api_key", apiKeyId: "k" } });
    if (r.ok) { expect(r.actor.capabilities).toContain("deploy:execute"); expect(r.actor.capabilities).not.toContain("deploy:production_bypass"); }
  });
  it("refuses owners who left, roles that can't deploy, and custom roles that removed deploying", async () => {
    m.owner.mockResolvedValueOnce(null);
    expect(await resolveApiKeyDeployActor("o", "k")).toMatchObject({ ok: false, status: 403, error: "api_key_owner_not_member" });
    m.owner.mockResolvedValueOnce({ userId: "u1", role: "read_only" });
    expect(await resolveApiKeyDeployActor("o", "k")).toMatchObject({ ok: false, error: "deploy_not_permitted" });
    m.removed = { removed: ["deploy:execute"] };
    expect(await resolveApiKeyDeployActor("o", "k")).toMatchObject({ ok: false, error: "deploy_not_permitted" });
    m.removed = "unavailable";
    expect(await resolveApiKeyDeployActor("o", "k")).toMatchObject({ ok: false, status: 503 });
  });
});

describe("createApiKeyGithubWriteGuard", () => {
  it("passes for a live key and resolves a token for the pinned installation", async () => {
    const g = guard();
    await expect(g()).resolves.toBeUndefined();
    expect(await g.resolveToken({ owner: "acme", repo: "api" })).toEqual({ ok: true, token: "ghs_x" });
    expect(m.enrolled).toHaveBeenCalled();
  });
  it("refuses a revoked, expired or rescoped key, a changed owner, and any bypass", async () => {
    m.key = { ...m.key, revokedAt: new Date() };
    await expect(guard()()).rejects.toThrow();
    m.key = { revokedAt: null, expiresAt: new Date(Date.now() - 1000), scopes: ["deploy:request"] };
    await expect(guard()()).rejects.toThrow();
    m.key = { revokedAt: null, expiresAt: null, scopes: ["*"] };
    await expect(guard()()).rejects.toThrow();
    m.key = { revokedAt: null, expiresAt: null, scopes: ["deploy:request"] };
    m.owner.mockResolvedValueOnce({ userId: "someone-else", role: "operator" });
    await expect(guard()()).rejects.toThrow();
    await expect(guard("production_bypass_dispatch")()).rejects.toThrow();
    expect(await guard("production_bypass_dispatch").resolveToken({ owner: "acme", repo: "api" })).toEqual({ ok: false, error: "github_write_authority_unavailable" });
  });
  it("requires an explicit deploy scope", () => {
    expect(hasExplicitDeployScope(["deploy:request"])).toBe(true);
    expect(hasExplicitDeployScope(["deploy:*"])).toBe(true);
    expect(hasExplicitDeployScope(["*"])).toBe(false);
  });
});
