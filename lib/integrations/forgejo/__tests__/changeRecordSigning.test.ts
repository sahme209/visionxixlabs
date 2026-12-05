import { spawnSync } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changeRecordSigner, signedRecordFile, verifyChangeRecord, verifySignedRecordFile } from "../changeRecordSigning";

const KEY = "k".repeat(40);

describe("changeRecordSigner", () => {
  it("needs an audit signing key of at least 32 characters", () => {
    expect(changeRecordSigner(undefined)).toBeNull();
    expect(changeRecordSigner("  short  ")).toBeNull();
    expect(changeRecordSigner(KEY)).not.toBeNull();
  });

  it("derives the same key every time, and a different one per signing key", () => {
    const a = changeRecordSigner(KEY)!;
    expect(changeRecordSigner(KEY)!.publicKey).toBe(a.publicKey);
    expect(changeRecordSigner("z".repeat(40))!.publicKey).not.toBe(a.publicKey);
    expect(a.keyId).toMatch(/^[0-9a-f]{16}$/);
    expect(Buffer.from(a.publicKey, "base64")).toHaveLength(32);
  });

  it("produces signatures stock tools verify with the published PEM", () => {
    const signer = changeRecordSigner(KEY)!;
    const text = '{\n  "kind": "v19.change_record"\n}';
    const ok = verify(null, Buffer.from(text), createPublicKey(signer.publicKeyPem), Buffer.from(signer.sign(text), "base64"));
    expect(ok).toBe(true);
  });
});

describe("verifyChangeRecord", () => {
  const signer = changeRecordSigner(KEY)!;
  const text = '{"kind":"v19.change_record","pullRequest":{"number":7}}';
  const signature = { alg: "Ed25519" as const, keyId: signer.keyId, publicKey: signer.publicKey, value: signer.sign(text) };

  it("accepts the record as signed, and against the trusted key", () => {
    expect(verifyChangeRecord(text, signature)).toBe("valid");
    expect(verifyChangeRecord(text, signature, signer.publicKey)).toBe("valid");
  });

  it("rejects any change to the record, a different key, or a mangled signature", () => {
    expect(verifyChangeRecord(text.replace("7", "8"), signature)).toBe("invalid");
    expect(verifyChangeRecord(text, signature, changeRecordSigner("z".repeat(40))!.publicKey)).toBe("unknown_key");
    expect(verifyChangeRecord(text, { ...signature, keyId: "0".repeat(16) })).toBe("malformed");
    expect(verifyChangeRecord(text, { ...signature, value: "AAAA" })).toBe("malformed");
    expect(verifyChangeRecord(text, { ...signature, alg: "RS256" as never })).toBe("malformed");
  });

  it("a forger can't swap in their own key when the reader pins V19's", () => {
    const forger = changeRecordSigner("f".repeat(40))!;
    const forged = { alg: "Ed25519" as const, keyId: forger.keyId, publicKey: forger.publicKey, value: forger.sign(text) };
    expect(verifyChangeRecord(text, forged)).toBe("valid");
    expect(verifyChangeRecord(text, forged, signer.publicKey)).toBe("unknown_key");
  });
});

describe("signed record file", () => {
  it("keeps the record's exact bytes and verifies end to end", () => {
    const signer = changeRecordSigner(KEY)!;
    const json = '{\n  "kind": "v19.change_record",\n  "note": "ünïcode | pipes"\n}';
    const file = signedRecordFile(json, "abc", { alg: "Ed25519", keyId: signer.keyId, publicKey: signer.publicKey, value: signer.sign(json) });
    expect(JSON.parse(file).record).toBe(json);
    expect(verifySignedRecordFile(file, signer.publicKey)).toBe("valid");
    expect(verifySignedRecordFile(file.replace("pipes", "pipez"), signer.publicKey)).toBe("invalid");
    expect(verifySignedRecordFile("not json")).toBe("malformed");
    expect(verifySignedRecordFile(JSON.stringify({ format: "other" }))).toBe("malformed");
  });
});

describe("scripts/forge/verify-change-record.mjs", () => {
  const signer = changeRecordSigner(KEY)!;
  const json = JSON.stringify({ kind: "v19.change_record", repository: "acme/api", pullRequest: { number: 7, headSha: "b".repeat(40) }, generatedAt: "2026-12-05T12:00:00.000Z", separationOfDuties: { met: true } }, null, 2);
  const dir = mkdtempSync(join(tmpdir(), "v19-record-"));
  const run = (text: string, key = signer.publicKey) => {
    const file = join(dir, `r${Math.random().toString(36).slice(2)}.signed.json`);
    writeFileSync(file, text);
    return spawnSync(process.execPath, ["scripts/forge/verify-change-record.mjs", file, key], { encoding: "utf8" });
  };
  const signedText = signedRecordFile(json, "x", { alg: "Ed25519", keyId: signer.keyId, publicKey: signer.publicKey, value: signer.sign(json) });

  it("says valid for an untouched record, offline", () => {
    const result = run(signedText);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Valid. acme/api#7");
    expect(result.stdout).toContain("Separation of duties: met.");
  });

  it("refuses an edited record, another key and junk", () => {
    expect(run(signedText.replace("acme/api", "acme/apx")).status).toBe(1);
    expect(run(signedText, changeRecordSigner("z".repeat(40))!.publicKey).status).toBe(1);
    expect(run("nope").status).toBe(2);
  });
});
