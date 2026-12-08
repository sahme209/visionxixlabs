import { hkdfSync } from "crypto";
import { decryptScopedWithKey, encryptScopedWithKey } from "./credentialVaultCrypto";

/**
 * Credential keyring (rotation-ready envelopes). Pure apart from reading the env passed in.
 *
 * Envelope v3: `v3.<keyId>.<v2 payload>`. Each record gets its own key, derived with HKDF-SHA256 from the
 * named master key and the record's context (workspace, provider, connection), and the context is also bound
 * as AES-GCM additional data. A stolen database row is useless without the master key; one record's key never
 * opens another workspace's record; and the key id says which master key to use, so keys can be rotated.
 *
 * Env:
 *  - CREDENTIAL_ENCRYPTION_KEYS="k2=<secret>;k1=<secret>"  first entry is the primary (new writes). Each secret
 *    is at least 32 characters. Ids are 1–16 lowercase letters or digits.
 *  - The existing CREDENTIAL_ENCRYPTION_KEY (or STARTER_TOKEN_SECRET) is always key id "k0".
 *  - V19_KEYRING_WRITE=on turns on v3 writes. Off (default) keeps writing v2, so a website rollback to an older
 *    build can still read everything. Reading v3 is always on.
 *
 * Rotation with rollback: add the new key first in the list (old stays listed), rewrap rows, and only remove
 * the old key once nothing uses it. Rolling back is moving the old key first again; nothing is lost because
 * every key that wrote a row is still listed.
 */
export interface Keyring {
  primary: string;
  writeV3: boolean;
  keys: ReadonlyMap<string, () => Uint8Array>;
}

const KEY_ID = /^[a-z0-9]{1,16}$/;
const V3 = /^v3\.([a-z0-9]{1,16})\.(.+)$/;

function deriveMaster(secret: string): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from("v19-keyring-master"), Buffer.from("master"), 32));
}

export function readKeyring(env: Record<string, string | undefined>, legacyKey: () => Uint8Array): Keyring {
  const keys = new Map<string, () => Uint8Array>();
  let primary = "k0";
  const raw = env.CREDENTIAL_ENCRYPTION_KEYS?.trim();
  if (raw) {
    const entries = raw.split(";").map((e) => e.trim()).filter(Boolean);
    entries.forEach((entry, i) => {
      const at = entry.indexOf("=");
      const id = at > 0 ? entry.slice(0, at).trim() : "";
      const secret = at > 0 ? entry.slice(at + 1).trim() : "";
      if (!KEY_ID.test(id)) throw new Error("CREDENTIAL_ENCRYPTION_KEYS has an invalid key id");
      if (id === "k0") throw new Error("Key id k0 is reserved for CREDENTIAL_ENCRYPTION_KEY");
      if (secret.length < 32) throw new Error(`CREDENTIAL_ENCRYPTION_KEYS key ${id} must be at least 32 characters`);
      if (keys.has(id)) throw new Error(`CREDENTIAL_ENCRYPTION_KEYS lists key ${id} twice`);
      const master = deriveMaster(secret);
      keys.set(id, () => master);
      if (i === 0) primary = id;
    });
  }
  keys.set("k0", legacyKey);
  return { primary, writeV3: env.V19_KEYRING_WRITE?.trim().toLowerCase() === "on", keys };
}

function recordKey(master: Uint8Array, context: string): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", master, Buffer.from("v19-credential-v3"), Buffer.from(context, "utf8"), 32));
}

export function isV3(value: string): boolean {
  return V3.test(value);
}

export function keyIdOfV3(value: string): string | null {
  return V3.exec(value)?.[1] ?? null;
}

export function encryptV3(ring: Keyring, plain: string, context: string): string {
  if (!context.trim()) throw new Error("Credential encryption context is required");
  const master = ring.keys.get(ring.primary);
  if (!master) throw new Error("Primary credential key is not configured");
  return `v3.${ring.primary}.${encryptScopedWithKey(recordKey(master(), context), plain, context)}`;
}

export function decryptV3(ring: Keyring, value: string, context: string): string {
  const m = V3.exec(value);
  if (!m) throw new Error("Invalid scoped credential payload");
  const master = ring.keys.get(m[1]);
  if (!master) throw new Error(`Credential key ${m[1]} is not configured`);
  return decryptScopedWithKey(recordKey(master(), context), m[2], context);
}
