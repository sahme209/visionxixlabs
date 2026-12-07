/**
 * Passkey (WebAuthn) checks for the back office lock. Pure: the server passes in the stored
 * challenge, expected origin and rp id. Supports ES256 (-7) and RS256 (-257), which cover
 * platform passkeys (iCloud Keychain, Google Password Manager, Windows Hello) and security keys.
 *
 * Registration takes the public key from the browser's getPublicKey() (SPKI), so no CBOR parsing
 * is needed; the credential id and flags are still read from the signed authenticator data.
 * Attestation is "none": V19 trusts the owner's own device, not a vendor certificate chain.
 */
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";

export const SUPPORTED_ALGORITHMS = [-7, -257] as const;
const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED_DATA = 0x40;

export type PasskeyError =
  | "malformed"
  | "wrong_type"
  | "wrong_challenge"
  | "wrong_origin"
  | "wrong_rp"
  | "user_not_verified"
  | "unsupported_algorithm"
  | "credential_mismatch"
  | "bad_signature"
  | "counter_went_back";

function fromB64url(value: unknown, maxBytes = 4096): Buffer | null {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  const buf = Buffer.from(value, "base64url");
  return buf.length > 0 && buf.length <= maxBytes ? buf : null;
}

export function sha256(data: Buffer | string): Buffer {
  return createHash("sha256").update(data).digest();
}

interface ClientData { type: string; challenge: string; origin: string; crossOrigin?: boolean }

function parseClientData(buf: Buffer): ClientData | null {
  try {
    const parsed = JSON.parse(buf.toString("utf8")) as Partial<ClientData>;
    if (typeof parsed.type !== "string" || typeof parsed.challenge !== "string" || typeof parsed.origin !== "string") return null;
    return parsed as ClientData;
  } catch {
    return null;
  }
}

function checkClientData(buf: Buffer, expected: { type: "webauthn.create" | "webauthn.get"; challenge: string; origin: string }): PasskeyError | null {
  const cd = parseClientData(buf);
  if (!cd) return "malformed";
  if (cd.type !== expected.type) return "wrong_type";
  if (cd.challenge !== expected.challenge) return "wrong_challenge";
  if (cd.origin !== expected.origin || cd.crossOrigin === true) return "wrong_origin";
  return null;
}

interface AuthData { rpIdHash: Buffer; flags: number; signCount: number; credentialId: Buffer | null }

function parseAuthData(buf: Buffer): AuthData | null {
  if (buf.length < 37) return null;
  const flags = buf[32];
  const signCount = buf.readUInt32BE(33);
  let credentialId: Buffer | null = null;
  if (flags & FLAG_ATTESTED_DATA) {
    if (buf.length < 37 + 16 + 2) return null;
    const len = buf.readUInt16BE(37 + 16);
    const start = 37 + 16 + 2;
    if (len === 0 || len > 1023 || buf.length < start + len) return null;
    credentialId = buf.subarray(start, start + len);
  }
  return { rpIdHash: buf.subarray(0, 32), flags, signCount, credentialId };
}

function checkAuthData(ad: AuthData, rpId: string): PasskeyError | null {
  if (!ad.rpIdHash.equals(sha256(rpId))) return "wrong_rp";
  if (!(ad.flags & FLAG_USER_PRESENT) || !(ad.flags & FLAG_USER_VERIFIED)) return "user_not_verified";
  return null;
}

export interface RegistrationInput {
  credentialId: unknown;
  clientDataJSON: unknown;
  authenticatorData: unknown;
  publicKey: unknown;
  publicKeyAlgorithm: unknown;
}

export type RegistrationResult =
  | { ok: true; credentialId: string; publicKey: string; algorithm: number; signCount: number }
  | { ok: false; error: PasskeyError };

export function verifyRegistration(input: RegistrationInput, expected: { challenge: string; origin: string; rpId: string }): RegistrationResult {
  const credentialId = fromB64url(input.credentialId, 1023);
  const clientData = fromB64url(input.clientDataJSON);
  const authData = fromB64url(input.authenticatorData);
  const spki = fromB64url(input.publicKey);
  const alg = input.publicKeyAlgorithm;
  if (!credentialId || !clientData || !authData || !spki || typeof alg !== "number") return { ok: false, error: "malformed" };
  if (!(SUPPORTED_ALGORITHMS as readonly number[]).includes(alg)) return { ok: false, error: "unsupported_algorithm" };
  const cdError = checkClientData(clientData, { type: "webauthn.create", ...expected });
  if (cdError) return { ok: false, error: cdError };
  const ad = parseAuthData(authData);
  if (!ad || !ad.credentialId) return { ok: false, error: "malformed" };
  const adError = checkAuthData(ad, expected.rpId);
  if (adError) return { ok: false, error: adError };
  if (!ad.credentialId.equals(credentialId)) return { ok: false, error: "credential_mismatch" };
  try {
    const key = createPublicKey({ key: spki, format: "der", type: "spki" });
    const type = key.asymmetricKeyType;
    if ((alg === -7 && type !== "ec") || (alg === -257 && type !== "rsa")) return { ok: false, error: "unsupported_algorithm" };
    if (alg === -7 && key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return { ok: false, error: "unsupported_algorithm" };
    if (alg === -257 && (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return { ok: false, error: "unsupported_algorithm" };
  } catch {
    return { ok: false, error: "malformed" };
  }
  return { ok: true, credentialId: credentialId.toString("base64url"), publicKey: spki.toString("base64url"), algorithm: alg, signCount: ad.signCount };
}

export interface AssertionInput {
  credentialId: unknown;
  clientDataJSON: unknown;
  authenticatorData: unknown;
  signature: unknown;
}

export interface StoredPasskey { credentialId: string; publicKey: string; algorithm: number; signCount: number }

export type AssertionResult = { ok: true; signCount: number } | { ok: false; error: PasskeyError };

export function verifyAssertion(input: AssertionInput, stored: StoredPasskey, expected: { challenge: string; origin: string; rpId: string }): AssertionResult {
  const credentialId = fromB64url(input.credentialId, 1023);
  const clientData = fromB64url(input.clientDataJSON);
  const authData = fromB64url(input.authenticatorData);
  const signature = fromB64url(input.signature, 1024);
  if (!credentialId || !clientData || !authData || !signature) return { ok: false, error: "malformed" };
  if (credentialId.toString("base64url") !== stored.credentialId) return { ok: false, error: "credential_mismatch" };
  const cdError = checkClientData(clientData, { type: "webauthn.get", ...expected });
  if (cdError) return { ok: false, error: cdError };
  const ad = parseAuthData(authData);
  if (!ad) return { ok: false, error: "malformed" };
  const adError = checkAuthData(ad, expected.rpId);
  if (adError) return { ok: false, error: adError };
  let valid = false;
  try {
    const key = createPublicKey({ key: Buffer.from(stored.publicKey, "base64url"), format: "der", type: "spki" });
    const signed = Buffer.concat([authData, sha256(clientData)]);
    if (stored.algorithm === -7) valid = cryptoVerify("sha256", signed, { key, dsaEncoding: "der" }, signature);
    else if (stored.algorithm === -257) valid = cryptoVerify("sha256", signed, key, signature);
    else return { ok: false, error: "unsupported_algorithm" };
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, error: "bad_signature" };
  // Authenticators that count (security keys) must move forward; synced passkeys report 0 always.
  if ((ad.signCount > 0 || stored.signCount > 0) && ad.signCount <= stored.signCount) return { ok: false, error: "counter_went_back" };
  return { ok: true, signCount: ad.signCount };
}
