import { createHash, createPrivateKey, createPublicKey, hkdfSync, sign, verify, type KeyObject } from "node:crypto";

/**
 * Signs V19 change records so anyone holding the record can check, without
 * V19 and without asking us, that V19 issued it and nobody changed it since.
 *
 * The Ed25519 key is derived from the application's audit signing key
 * (AUDIT_SIGNING_KEY, held outside the database), so there is no second
 * secret to manage. The public half is published at /api/trust/change-record-key
 * and inside every signed record, and verifies with stock tools (OpenSSL,
 * Node, Python). The signature covers the exact bytes of the JSON record.
 *
 * Pure: callers pass the key in.
 */

export const CHANGE_RECORD_SIGNATURE_ALG = "Ed25519" as const;
const DERIVATION_INFO = "v19-change-record-ed25519-v1";
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export interface ChangeRecordSigner {
  keyId: string;
  /** Raw 32-byte public key, base64. */
  publicKey: string;
  /** SubjectPublicKeyInfo PEM, for `openssl pkeyutl -verify`. */
  publicKeyPem: string;
  /** Base64 signature over the exact UTF-8 bytes of `text`. */
  sign(text: string): string;
}

export interface ChangeRecordSignature {
  alg: typeof CHANGE_RECORD_SIGNATURE_ALG;
  keyId: string;
  publicKey: string;
  value: string;
}

/** Null when the audit signing key isn't set or is shorter than 32 characters. */
export function changeRecordSigner(auditSigningKey: string | null | undefined): ChangeRecordSigner | null {
  const key = auditSigningKey?.trim();
  if (!key || key.length < 32) return null;
  const seed = Buffer.from(hkdfSync("sha256", key, "v19-change-records", DERIVATION_INFO, 32));
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: "der", type: "pkcs8" });
  const publicKeyObject = createPublicKey(privateKey);
  const raw = (publicKeyObject.export({ format: "der", type: "spki" }) as Buffer).subarray(SPKI_ED25519_PREFIX.length);
  return {
    keyId: keyIdFor(raw),
    publicKey: raw.toString("base64"),
    publicKeyPem: publicKeyObject.export({ format: "pem", type: "spki" }).toString(),
    sign: (text) => sign(null, Buffer.from(text, "utf8"), privateKey).toString("base64"),
  };
}

/** First 16 hex characters of the SHA-256 of the raw public key. */
export function keyIdFor(rawPublicKey: Buffer): string {
  return createHash("sha256").update(rawPublicKey).digest("hex").slice(0, 16);
}

function publicKeyFromRaw(base64: string): KeyObject | null {
  const raw = Buffer.from(base64, "base64");
  if (raw.length !== 32) return null;
  try {
    return createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw]), format: "der", type: "spki" });
  } catch {
    return null;
  }
}

export type ChangeRecordVerdict = "valid" | "invalid" | "unknown_key" | "malformed";

/**
 * Checks a signature over the record text. With `trustedPublicKey` (base64, raw)
 * the signature must come from that key; without it, the key named in the
 * signature is used, which only proves the record wasn't changed after signing.
 */
export function verifyChangeRecord(text: string, signature: ChangeRecordSignature, trustedPublicKey?: string): ChangeRecordVerdict {
  if (signature.alg !== CHANGE_RECORD_SIGNATURE_ALG || typeof signature.value !== "string") return "malformed";
  if (trustedPublicKey && trustedPublicKey !== signature.publicKey) return "unknown_key";
  const publicKey = publicKeyFromRaw(signature.publicKey);
  if (!publicKey) return "malformed";
  if (keyIdFor(Buffer.from(signature.publicKey, "base64")) !== signature.keyId) return "malformed";
  const value = Buffer.from(signature.value, "base64");
  if (value.length !== 64) return "malformed";
  return verify(null, Buffer.from(text, "utf8"), publicKey, value) ? "valid" : "invalid";
}

export const SIGNED_RECORD_FORMAT = "v19.signed_change_record" as const;

/**
 * One file holding the record's exact JSON text and its signature. The record
 * is kept as a string so its bytes survive: verify `record` as-is.
 */
export function signedRecordFile(json: string, sha256: string, signature: ChangeRecordSignature): string {
  return `${JSON.stringify({ format: SIGNED_RECORD_FORMAT, sha256, signature, record: json }, null, 2)}\n`;
}

/** Reads a signed record file and checks it; `trustedPublicKey` is the key published at /api/trust/change-record-key. */
export function verifySignedRecordFile(text: string, trustedPublicKey?: string): ChangeRecordVerdict {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return "malformed"; }
  if (!parsed || typeof parsed !== "object") return "malformed";
  const file = parsed as { format?: unknown; record?: unknown; signature?: unknown };
  if (file.format !== SIGNED_RECORD_FORMAT || typeof file.record !== "string" || !file.signature || typeof file.signature !== "object") return "malformed";
  return verifyChangeRecord(file.record, file.signature as ChangeRecordSignature, trustedPublicKey);
}
