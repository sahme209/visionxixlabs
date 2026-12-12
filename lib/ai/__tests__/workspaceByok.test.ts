import { beforeEach, describe, expect, it, vi } from "vitest";

const { generate, stream } = vi.hoisted(() => ({ generate: vi.fn(), stream: vi.fn() }));
vi.mock("ai", () => ({ generateText: generate, streamText: stream, gateway: {} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
// No customer key in these tests: provider keys use V19's own keys (customerKey.test.ts covers the other case).
vi.mock("@/lib/security/customerKeyServer", async () => {
  const vault = await import("@/lib/security/credentialVault");
  return { encryptSecretValue: async (_o: string, v: string, c: string) => vault.encryptScopedCredential(v, c), decryptSecretValue: async (_o: string, v: string, c: string) => vault.decryptScopedCredential(v, c) };
});

import { BYOK, byokEncryptionContext, byokFeeCents, isByokProvider, validByokKey } from "../workspaceByokPolicy";
import { deleteWorkspaceProviderKey, listWorkspaceProviderKeys, readWorkspaceByokCredentials, saveWorkspaceProviderKey } from "../workspaceByok";
import { VercelGatewayProvider } from "../providers/VercelGatewayProvider";
import { gatewayCustomerBilledCents } from "@/lib/billing/reconcileGatewayUsage";

const ANTHROPIC_KEY = "sk-ant-api03-" + "a".repeat(40) + "WXYZ";
const OPENAI_KEY = "sk-proj-" + "b".repeat(40) + "1234";

function memoryRepo() {
  const rows = new Map<string, { organizationId: string; provider: string; encryptedKey: string; lastFour: string; createdBy: string; updatedAt: Date }>();
  const k = (o: string, p: string) => `${o}|${p}`;
  return {
    rows,
    workspaceProviderKey: {
      findMany: vi.fn(async ({ where }: { where: { organizationId: string; provider?: { in: string[] } } }) =>
        [...rows.values()].filter((r) => r.organizationId === where.organizationId && (!where.provider || where.provider.in.includes(r.provider)))),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const id = k(where.organizationId_provider.organizationId, where.organizationId_provider.provider);
        const row = rows.has(id) ? { ...rows.get(id)!, ...update, updatedAt: new Date() } : { ...create, updatedAt: new Date() };
        rows.set(id, row);
        return row;
      }),
      deleteMany: vi.fn(async ({ where }: any) => ({ count: rows.delete(k(where.organizationId, where.provider)) ? 1 : 0 })),
    },
  } as any;
}

describe("bring your own key policy", () => {
  it("accepts only supported providers and key shapes", () => {
    expect(isByokProvider("anthropic")).toBe(true);
    expect(isByokProvider("openai")).toBe(true);
    expect(isByokProvider("vercel_gateway")).toBe(false);
    expect(validByokKey("anthropic", ANTHROPIC_KEY)).toBe(true);
    expect(validByokKey("openai", OPENAI_KEY)).toBe(true);
    expect(validByokKey("openai", ANTHROPIC_KEY)).toBe(false);
    expect(validByokKey("anthropic", OPENAI_KEY)).toBe(false);
    expect(validByokKey("anthropic", "sk-ant-short")).toBe(false);
    expect(validByokKey("anthropic", ANTHROPIC_KEY + " ")).toBe(false);
  });

  it("charges 10% of list price, rounded up to the cent", () => {
    expect(BYOK.feeRate).toBe(0.1);
    expect(byokFeeCents(0)).toBe(0);
    expect(byokFeeCents(1)).toBe(1);
    expect(byokFeeCents(1000)).toBe(100);
    expect(byokFeeCents(1005)).toBe(101);
    expect(() => byokFeeCents(-1)).toThrow();
  });

  it("binds the encryption context to one workspace and provider", () => {
    expect(byokEncryptionContext("org-a", "anthropic")).not.toBe(byokEncryptionContext("org-b", "anthropic"));
    expect(byokEncryptionContext("org-a", "anthropic")).not.toBe(byokEncryptionContext("org-a", "openai"));
  });
});

describe("workspace provider key storage", () => {
  beforeEach(() => { process.env.CREDENTIAL_ENCRYPTION_KEY = "x".repeat(48); });

  it("stores the key encrypted, lists only its last four, and decrypts for the Gateway", async () => {
    const repo = memoryRepo();
    const saved = await saveWorkspaceProviderKey({ organizationId: "org-1", provider: "anthropic", key: ANTHROPIC_KEY, actorId: "user-1" }, repo);
    expect(saved).toMatchObject({ provider: "anthropic", lastFour: "WXYZ" });
    const stored = [...repo.rows.values()][0];
    expect(stored.encryptedKey).not.toContain(ANTHROPIC_KEY);
    expect(JSON.stringify(await listWorkspaceProviderKeys("org-1", repo))).not.toContain(ANTHROPIC_KEY);
    expect(await readWorkspaceByokCredentials("org-1", repo)).toEqual({ anthropic: [{ apiKey: ANTHROPIC_KEY }] });
  });

  it("returns nothing for a workspace without keys or without an organization", async () => {
    const repo = memoryRepo();
    expect(await readWorkspaceByokCredentials("org-1", repo)).toBeNull();
    expect(await readWorkspaceByokCredentials(undefined, repo)).toBeNull();
  });

  it("refuses a key copied into another workspace instead of falling back silently", async () => {
    const repo = memoryRepo();
    await saveWorkspaceProviderKey({ organizationId: "org-1", provider: "anthropic", key: ANTHROPIC_KEY, actorId: "user-1" }, repo);
    const copied = [...repo.rows.values()][0];
    repo.rows.set("org-2|anthropic", { ...copied, organizationId: "org-2" });
    await expect(readWorkspaceByokCredentials("org-2", repo)).rejects.toThrow();
  });

  it("rejects a malformed key before storing anything", async () => {
    const repo = memoryRepo();
    await expect(saveWorkspaceProviderKey({ organizationId: "org-1", provider: "openai", key: "not-a-key", actorId: "u" }, repo)).rejects.toThrow("byok_key_invalid");
    expect(repo.rows.size).toBe(0);
  });

  it("removes a key", async () => {
    const repo = memoryRepo();
    await saveWorkspaceProviderKey({ organizationId: "org-1", provider: "openai", key: OPENAI_KEY, actorId: "u" }, repo);
    expect(await deleteWorkspaceProviderKey("org-1", "openai", repo)).toBe(true);
    expect(await deleteWorkspaceProviderKey("org-1", "openai", repo)).toBe(false);
    expect(await readWorkspaceByokCredentials("org-1", repo)).toBeNull();
  });
});

describe("Gateway request and settlement", () => {
  beforeEach(() => { vi.clearAllMocks(); process.env.AI_GATEWAY_API_KEY = "gateway-test-key"; });

  it("sends workspace keys only in providerOptions.gateway.byok", async () => {
    generate.mockResolvedValue({ text: "ok", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, providerMetadata: { gateway: { generationId: "gen_byok" } } });
    const byok = { anthropic: [{ apiKey: ANTHROPIC_KEY }] };
    await new VercelGatewayProvider("anthropic/claude-sonnet-5.5").generateTextOnce("hi", { organizationId: "org-1", byok });
    const call = generate.mock.calls[0][0];
    expect(call.providerOptions.gateway.byok).toEqual(byok);
    expect(JSON.stringify({ ...call, providerOptions: { ...call.providerOptions, gateway: { ...call.providerOptions.gateway, byok: undefined } } })).not.toContain(ANTHROPIC_KEY);
  });

  it("sends no byok field when the workspace has no key", async () => {
    generate.mockResolvedValue({ text: "ok", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, providerMetadata: { gateway: { generationId: "gen_plain" } } });
    await new VercelGatewayProvider("anthropic/claude-sonnet-5.5").generateTextOnce("hi", { organizationId: "org-1" });
    expect(generate.mock.calls[0][0].providerOptions.gateway).not.toHaveProperty("byok");
  });

  it("bills a BYOK generation at 10% of list price plus any Gateway fee", () => {
    expect(gatewayCustomerBilledCents({ totalCost: 0, isByok: true, upstreamInferenceCost: 2.0 })).toEqual({ providerCostCents: 0, billedCents: 20 });
    expect(gatewayCustomerBilledCents({ totalCost: 0.01, isByok: true, upstreamInferenceCost: 0.05 })).toEqual({ providerCostCents: 1, billedCents: 2 });
  });

  it("bills a fallback to V19's own credentials at the normal rate", () => {
    expect(gatewayCustomerBilledCents({ totalCost: 2.0, isByok: false, upstreamInferenceCost: 0 })).toEqual({ providerCostCents: 200, billedCents: 300 });
    expect(gatewayCustomerBilledCents({ totalCost: 2.0 })).toEqual({ providerCostCents: 200, billedCents: 300 });
  });

  it("refuses to settle a BYOK generation without its list cost", () => {
    expect(() => gatewayCustomerBilledCents({ totalCost: 0, isByok: true })).toThrow("invalid_gateway_cost");
  });
});
