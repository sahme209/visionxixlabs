// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ updateMany: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { webhookEndpoint: { updateMany: m.updateMany } } }));
import { encryptLegacySecret } from "../deliverWebhook";
import { _resetEncryptionKeyCache, decryptField, encryptField, isEncryptedValue } from "@/lib/security/fieldEncryption";

const KEY = "k".repeat(48);
beforeEach(() => { vi.clearAllMocks(); m.updateMany.mockResolvedValue({ count: 1 }); vi.stubEnv("FIELD_ENCRYPTION_KEY", KEY); _resetEncryptionKeyCache(); });
afterEach(() => { vi.unstubAllEnvs(); _resetEncryptionKeyCache(); });

describe("encryptLegacySecret", () => {
  it("rewrites a plain secret encrypted, only if the row still holds that plain value", async () => {
    expect(await encryptLegacySecret("w1", "whsec_plain")).toBe(true);
    const arg = m.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: "w1", secret: "whsec_plain" });
    expect(isEncryptedValue(arg.data.secret)).toBe(true);
    expect(decryptField(arg.data.secret)).toBe("whsec_plain");
  });
  it("leaves already-encrypted secrets alone", async () => {
    expect(await encryptLegacySecret("w1", encryptField("x"))).toBe(false);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("does nothing without an encryption key", async () => {
    vi.stubEnv("FIELD_ENCRYPTION_KEY", ""); _resetEncryptionKeyCache();
    expect(await encryptLegacySecret("w1", "plain")).toBe(false);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("never throws when the write fails, and reports a lost race", async () => {
    m.updateMany.mockRejectedValueOnce(new Error("db down"));
    expect(await encryptLegacySecret("w1", "plain")).toBe(false);
    m.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await encryptLegacySecret("w1", "plain")).toBe(false);
  });
});
