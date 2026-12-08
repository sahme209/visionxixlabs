import { createCipheriv, createDecipheriv, randomBytes, createHash, createHmac } from "crypto";
import { encryptScopedWithKey, decryptScopedWithKey } from "./credentialVaultCrypto";
import { decryptV3, encryptV3, isV3, readKeyring, keyIdOfV3, type Keyring } from "./keyring";

const ALG = "aes-256-gcm";
const IV_LEN = 12;
const AUTH_TAG_LEN = 16;

function getKey(): Buffer {
  const secret =
    process.env.CREDENTIAL_ENCRYPTION_KEY || process.env.STARTER_TOKEN_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY or STARTER_TOKEN_SECRET (min 32 chars) required"
    );
  }
  return createHash("sha256").update(secret.slice(0, 128)).digest();
}

/**
 * Phase 5: Enterprise credential vault.
 * AES-256-GCM encryption, per-record random IV.
 * Format: iv(12) + authTag(16) + ciphertext — base64url encoded.
 */
export function encryptCredential(plain: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALG, key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, enc]).toString("base64url");
}

export function decryptCredential(encrypted: string): string {
  const key = getKey();
  const buf = Buffer.from(encrypted, "base64url");
  if (buf.length < IV_LEN + AUTH_TAG_LEN) throw new Error("Invalid encrypted payload");
  const iv = buf.subarray(0, IV_LEN);
  const authTag = buf.subarray(IV_LEN, IV_LEN + AUTH_TAG_LEN);
  const data = buf.subarray(IV_LEN + AUTH_TAG_LEN);
  const decipher = createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(authTag);
  return decipher.update(data) + decipher.final("utf8");
}

/**
 * Encrypt a credential that belongs to one specific tenant integration.
 *
 * AES-GCM authenticates the supplied context as additional authenticated
 * data. That means an encrypted Slack credential cannot be copied into a
 * different organization, provider, or connection record and still decrypt.
 * New OAuth integrations must use this API rather than the legacy envelope.
 */
export function encryptScopedCredential(plain: string, context: string): string {
  if (!context.trim()) throw new Error("Credential encryption context is required");
  const ring = currentKeyring();
  if (ring.writeV3) return encryptV3(ring, plain, context);
  const key = getKey();
  return encryptScopedWithKey(key, plain, context);
}

/** Decrypts only a context-bound v2 credential envelope. */
export function decryptScopedCredential(encrypted: string, context: string): string {
  if (!context.trim()) throw new Error("Credential decryption context is required");
  if (isV3(encrypted)) return decryptV3(currentKeyring(), encrypted, context);
  if (!encrypted.startsWith("v2.")) throw new Error("Invalid scoped credential payload");
  const key = getKey();
  return decryptScopedWithKey(key, encrypted, context);
}

function currentKeyring(): Keyring {
  return readKeyring(process.env, () => getKey());
}

/** Which key a stored scoped credential was written with, without decrypting it. */
export function scopedCredentialKeyId(encrypted: string): string | null {
  if (isV3(encrypted)) return keyIdOfV3(encrypted);
  return encrypted.startsWith("v2.") ? "legacy" : null;
}

/**
 * Re-encrypt one scoped credential under the current primary key (key rotation). Returns null when it is
 * already current or when writing keyed envelopes is off, so callers only write rows that change. The old
 * key must stay in the keyring until every row is rewrapped; that is the rollback path.
 */
export function rewrapScopedCredential(encrypted: string, context: string): string | null {
  const ring = currentKeyring();
  if (!ring.writeV3) return null;
  if (isV3(encrypted) && keyIdOfV3(encrypted) === ring.primary) return null;
  return encryptV3(ring, decryptScopedCredential(encrypted, context), context);
}

/**
 * A short keyed fingerprint of a secret value, bound to its context (V19 Secrets). It tells two versions apart
 * and links a version to the workloads that received it, without revealing the value: the key never leaves the
 * server, so a fingerprint can't be checked against guesses offline.
 */
export function fingerprintSecretValue(plain: string, context: string): string {
  if (!context.trim()) throw new Error("Fingerprint context is required");
  const key = createHash("sha256").update("v19-secret-fingerprint\u0000").update(getKey()).digest();
  return `fp_${createHmac("sha256", key).update(context).update("\u0000").update(plain, "utf8").digest("hex").slice(0, 16)}`;
}
