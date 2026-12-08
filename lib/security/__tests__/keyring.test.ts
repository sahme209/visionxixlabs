import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptScopedCredential, encryptScopedCredential, rewrapScopedCredential, scopedCredentialKeyId } from "../credentialVault";

const LEGACY = "l".repeat(40);
const K1 = "a".repeat(40);
const K2 = "b".repeat(40);
const CTX = "org_1:slack:conn_1";

function env(vars: Record<string, string | undefined>) {
  vi.stubEnv("CREDENTIAL_ENCRYPTION_KEY", LEGACY);
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v as string);
}

afterEach(() => vi.unstubAllEnvs());

describe("credential keyring", () => {
  it("keeps writing v2 while keyed writes are off, and still reads v3", () => {
    env({ CREDENTIAL_ENCRYPTION_KEYS: `k1=${K1}`, V19_KEYRING_WRITE: "on" });
    const v3 = encryptScopedCredential("tok", CTX);
    vi.stubEnv("V19_KEYRING_WRITE", "");
    const v2 = encryptScopedCredential("tok", CTX);
    expect(v2.startsWith("v2.")).toBe(true);
    expect(decryptScopedCredential(v3, CTX)).toBe("tok");
    expect(decryptScopedCredential(v2, CTX)).toBe("tok");
  });

  it("writes v3 under the primary key with a per-record key bound to its context", () => {
    env({ CREDENTIAL_ENCRYPTION_KEYS: `k1=${K1}`, V19_KEYRING_WRITE: "on" });
    const v3 = encryptScopedCredential("tok", CTX);
    expect(scopedCredentialKeyId(v3)).toBe("k1");
    expect(() => decryptScopedCredential(v3, "org_2:slack:conn_1")).toThrow();
  });

  it("rotates and rolls back without losing a record", () => {
    env({ CREDENTIAL_ENCRYPTION_KEYS: `k1=${K1}`, V19_KEYRING_WRITE: "on" });
    const old = encryptScopedCredential("tok", CTX);
    const legacy = (() => { vi.stubEnv("V19_KEYRING_WRITE", ""); const v = encryptScopedCredential("tok", CTX); vi.stubEnv("V19_KEYRING_WRITE", "on"); return v; })();
    // Rotate: k2 first, k1 kept.
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEYS", `k2=${K2};k1=${K1}`);
    const rewrapped = rewrapScopedCredential(old, CTX)!;
    expect(scopedCredentialKeyId(rewrapped)).toBe("k2");
    expect(scopedCredentialKeyId(rewrapScopedCredential(legacy, CTX)!)).toBe("k2");
    expect(rewrapScopedCredential(rewrapped, CTX)).toBeNull();
    expect(decryptScopedCredential(old, CTX)).toBe("tok");
    // Roll back: k1 primary again, k2 still listed, so the rewrapped row reads.
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEYS", `k1=${K1};k2=${K2}`);
    expect(decryptScopedCredential(rewrapped, CTX)).toBe("tok");
    // Removing a key that still has rows fails closed, never silently.
    vi.stubEnv("CREDENTIAL_ENCRYPTION_KEYS", `k1=${K1}`);
    expect(() => decryptScopedCredential(rewrapped, CTX)).toThrow(/k2 is not configured/);
  });

  it("refuses a malformed keyring", () => {
    for (const bad of ["k1=short", "BAD=" + K1, `k0=${K1}`, `k1=${K1};k1=${K2}`]) {
      env({ CREDENTIAL_ENCRYPTION_KEYS: bad, V19_KEYRING_WRITE: "on" });
      expect(() => encryptScopedCredential("tok", CTX)).toThrow();
    }
  });
});
