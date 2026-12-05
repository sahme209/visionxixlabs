#!/usr/bin/env node
/**
 * Checks a signed V19 change record offline, without V19.
 *
 *   node scripts/forge/verify-change-record.mjs change-record-acme-api-pr7-abc1234.signed.json <public-key>
 *
 * <public-key> is the base64 `publicKey` from GET /api/trust/change-record-key,
 * fetched once and kept (pin it: a record signed with any other key is refused).
 * Exit 0 = valid, 1 = invalid or a different key, 2 = unreadable input.
 * Uses only Node's built-in crypto; no network.
 */
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";

const [file, trustedKey] = process.argv.slice(2);
if (!file || !trustedKey) {
  console.error("Usage: verify-change-record.mjs <file.signed.json> <public key from /api/trust/change-record-key>");
  process.exit(2);
}

let signed;
try {
  signed = JSON.parse(readFileSync(file, "utf8"));
} catch {
  console.error("Can't read that file as JSON.");
  process.exit(2);
}
if (signed?.format !== "v19.signed_change_record" || typeof signed.record !== "string" || signed.signature?.alg !== "Ed25519") {
  console.error("That isn't a signed V19 change record.");
  process.exit(2);
}
if (signed.signature.publicKey !== trustedKey) {
  console.error("Signed with a different key than the one you trust. Not valid.");
  process.exit(1);
}

const raw = Buffer.from(trustedKey, "base64");
const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]);
const ok = raw.length === 32 && verify(null, Buffer.from(signed.record, "utf8"), createPublicKey({ key: spki, format: "der", type: "spki" }), Buffer.from(signed.signature.value, "base64"));
const digest = createHash("sha256").update(signed.record).digest("hex");
if (!ok) {
  console.error("Signature does not match: the record was changed after V19 signed it.");
  process.exit(1);
}
const record = JSON.parse(signed.record);
console.log(`Valid. ${record.repository}#${record.pullRequest?.number} at ${record.pullRequest?.headSha}, generated ${record.generatedAt}.`);
console.log(`SHA-256 ${digest}${signed.sha256 && signed.sha256 !== digest ? " (differs from the sha256 field in the file)" : ""}`);
if (record.separationOfDuties) console.log(`Separation of duties: ${record.separationOfDuties.met ? "met" : "not met"}.`);
