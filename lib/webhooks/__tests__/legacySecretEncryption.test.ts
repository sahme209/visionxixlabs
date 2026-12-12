// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ updateMany: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { webhookEndpoint: { updateMany: m.updateMany } } }));
vi.mock("@/lib/security/customerKeyServer", async () => {
  const v = await import("@/lib/security/credentialVault");
  return {
    encryptSecretValue: async (_o: string, p: string, c: string) => v.encryptScopedCredential(p, c),
    decryptSecretValue: async (_o: string, x: string, c: string) => v.decryptScopedCredential(x, c),
  };
});
import { encryptLegacySecret } from "../deliverWebhook";
import { isSealedWebhookSecret, openWebhookSecret, sealWebhookSecret } from "../webhookSecret";
import { _resetEncryptionKeyCache, encryptField } from "@/lib/security/fieldEncryption";

const KEY = "k".repeat(48);
beforeEach(() => {
  vi.clearAllMocks(); m.updateMany.mockResolvedValue({ count: 1 });
  vi.stubEnv("FIELD_ENCRYPTION_KEY", KEY); vi.stubEnv("CREDENTIAL_ENCRYPTION_KEY", "c".repeat(48)); _resetEncryptionKeyCache();
});
afterEach(() => { vi.unstubAllEnvs(); _resetEncryptionKeyCache(); });

describe("encryptLegacySecret", () => {
  it("rewrites a plain secret sealed to the workspace, only if the row still holds that plain value", async () => {
    expect(await encryptLegacySecret("w1", "whsec_plain", "ws_1")).toBe(true);
    const arg = m.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: "w1", organizationId: "ws_1", secret: "whsec_plain" });
    expect(isSealedWebhookSecret(arg.data.secret)).toBe(true);
    expect(await openWebhookSecret("ws_1", arg.data.secret)).toBe("whsec_plain");
  });
  it("rewrites an old field-key (enc:v1) secret sealed too", async () => {
    const old = encryptField("whsec_old");
    expect(await encryptLegacySecret("w1", old, "ws_1")).toBe(true);
    const arg = m.updateMany.mock.calls[0][0];
    expect(arg.where.secret).toBe(old);
    expect(await openWebhookSecret("ws_1", arg.data.secret)).toBe("whsec_old");
  });
  it("leaves already-sealed secrets alone", async () => {
    expect(await encryptLegacySecret("w1", await sealWebhookSecret("ws_1", "x"), "ws_1")).toBe(false);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("a sealed secret does not open for another workspace", async () => {
    const sealed = await sealWebhookSecret("ws_1", "x");
    await expect(openWebhookSecret("ws_2", sealed)).rejects.toThrow();
  });
  it("does nothing without a credential key", async () => {
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEY", ""); vi.stubEnv("STARTER_TOKEN_SECRET", "");
    expect(await encryptLegacySecret("w1", "plain", "ws_1")).toBe(false);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("never throws when the write fails, and reports a lost race", async () => {
    m.updateMany.mockRejectedValueOnce(new Error("db down"));
    expect(await encryptLegacySecret("w1", "plain", "ws_1")).toBe(false);
    m.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await encryptLegacySecret("w1", "plain", "ws_1")).toBe(false);
  });
});
