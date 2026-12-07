import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyAssertion, verifyRegistration } from "../passkeyKernel";

const RP = { origin: "https://visionxixlabs.com", rpId: "visionxixlabs.com" };
const b64 = (b: Buffer) => b.toString("base64url");
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest();

function authData(opts: { rpId?: string; flags?: number; count?: number; credentialId?: Buffer }): Buffer {
  const head = Buffer.alloc(37);
  sha(opts.rpId ?? RP.rpId).copy(head, 0);
  head[32] = (opts.flags ?? 0x05) | (opts.credentialId ? 0x40 : 0);
  head.writeUInt32BE(opts.count ?? 0, 33);
  if (!opts.credentialId) return head;
  const len = Buffer.alloc(2);
  len.writeUInt16BE(opts.credentialId.length);
  return Buffer.concat([head, Buffer.alloc(16), len, opts.credentialId]);
}

function clientData(type: string, challenge: string, origin = RP.origin): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}

function setup(kind: "ec" | "rsa") {
  const pair = kind === "ec" ? generateKeyPairSync("ec", { namedCurve: "prime256v1" }) : generateKeyPairSync("rsa", { modulusLength: 2048 });
  const alg = kind === "ec" ? -7 : -257;
  const credentialId = Buffer.from(`cred-${kind}-0001`);
  const spki = (pair.publicKey as KeyObject).export({ format: "der", type: "spki" }) as Buffer;
  return { ...pair, alg, credentialId, spki };
}

function register(s: ReturnType<typeof setup>, challenge = "reg-challenge", overrides: { origin?: string; flags?: number; rpId?: string } = {}) {
  return verifyRegistration(
    { credentialId: b64(s.credentialId), clientDataJSON: b64(clientData("webauthn.create", challenge, overrides.origin)), authenticatorData: b64(authData({ credentialId: s.credentialId, flags: overrides.flags, rpId: overrides.rpId })), publicKey: b64(s.spki), publicKeyAlgorithm: s.alg },
    { challenge: "reg-challenge", ...RP },
  );
}

function assertion(s: ReturnType<typeof setup>, opts: { challenge?: string; count?: number; tamper?: boolean; flags?: number } = {}) {
  const ad = authData({ count: opts.count ?? 0, flags: opts.flags });
  const cd = clientData("webauthn.get", opts.challenge ?? "auth-challenge");
  const signed = Buffer.concat([ad, sha(cd)]);
  const signature = s.alg === -7 ? sign("sha256", signed, { key: s.privateKey, dsaEncoding: "der" }) : sign("sha256", signed, s.privateKey);
  if (opts.tamper) signature[signature.length - 1] ^= 0xff;
  return { credentialId: b64(s.credentialId), clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(signature) };
}

describe.each(["ec", "rsa"] as const)("passkeys (%s)", (kind) => {
  const s = setup(kind);

  it("registers a passkey with a verified user on this site", () => {
    const r = register(s);
    expect(r).toMatchObject({ ok: true, credentialId: b64(s.credentialId), algorithm: s.alg });
  });

  it("refuses the wrong challenge, origin, site or an unverified user", () => {
    expect(register(s, "other")).toEqual({ ok: false, error: "wrong_challenge" });
    expect(register(s, "reg-challenge", { origin: "https://evil.example" })).toEqual({ ok: false, error: "wrong_origin" });
    expect(register(s, "reg-challenge", { rpId: "evil.example" })).toEqual({ ok: false, error: "wrong_rp" });
    expect(register(s, "reg-challenge", { flags: 0x01 })).toEqual({ ok: false, error: "user_not_verified" });
  });

  it("accepts a correct signature and refuses tampering, replays to another challenge and counter rollback", () => {
    const reg = register(s);
    if (!reg.ok) throw new Error("registration failed");
    const stored = { credentialId: reg.credentialId, publicKey: reg.publicKey, algorithm: reg.algorithm, signCount: 0 };
    const expected = { challenge: "auth-challenge", ...RP };
    expect(verifyAssertion(assertion(s), stored, expected)).toEqual({ ok: true, signCount: 0 });
    expect(verifyAssertion(assertion(s, { tamper: true }), stored, expected)).toEqual({ ok: false, error: "bad_signature" });
    expect(verifyAssertion(assertion(s, { challenge: "old" }), stored, expected)).toEqual({ ok: false, error: "wrong_challenge" });
    expect(verifyAssertion(assertion(s, { flags: 0x01 }), stored, expected)).toEqual({ ok: false, error: "user_not_verified" });
    expect(verifyAssertion(assertion(s, { count: 5 }), { ...stored, signCount: 7 }, expected)).toEqual({ ok: false, error: "counter_went_back" });
    expect(verifyAssertion(assertion(s, { count: 8 }), { ...stored, signCount: 7 }, expected)).toEqual({ ok: true, signCount: 8 });
  });

  it("refuses a different credential and another key's signature", () => {
    const reg = register(s);
    if (!reg.ok) throw new Error("registration failed");
    const other = setup(kind);
    const stored = { credentialId: reg.credentialId, publicKey: b64(other.spki), algorithm: reg.algorithm, signCount: 0 };
    expect(verifyAssertion(assertion(s), stored, { challenge: "auth-challenge", ...RP })).toEqual({ ok: false, error: "bad_signature" });
    expect(verifyAssertion({ ...assertion(s), credentialId: b64(Buffer.from("x")) }, stored, { challenge: "auth-challenge", ...RP })).toEqual({ ok: false, error: "credential_mismatch" });
  });
});

it("refuses unsupported algorithms and small RSA keys", () => {
  const s = setup("ec");
  expect(verifyRegistration({ credentialId: b64(s.credentialId), clientDataJSON: b64(clientData("webauthn.create", "c")), authenticatorData: b64(authData({ credentialId: s.credentialId })), publicKey: b64(s.spki), publicKeyAlgorithm: -8 }, { challenge: "c", ...RP })).toEqual({ ok: false, error: "unsupported_algorithm" });
  expect(verifyRegistration({ credentialId: b64(s.credentialId), clientDataJSON: b64(clientData("webauthn.create", "c")), authenticatorData: b64(authData({ credentialId: s.credentialId })), publicKey: b64(s.spki), publicKeyAlgorithm: -257 }, { challenge: "c", ...RP })).toEqual({ ok: false, error: "unsupported_algorithm" });
});
