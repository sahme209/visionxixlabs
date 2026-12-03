/**
 * The auditor-facing files of a release evidence pack (pure): verification steps, an offline verifier
 * script with no dependencies, CSV views of the pack, and the zip that holds them.
 */
import { PassThrough } from "node:stream";
import { ZipArchive } from "archiver";
import { EVIDENCE_DIGEST_COVERS, evidenceBody, type ReleaseEvidencePack } from "./releaseEvidencePack";

export interface PackSignatureView { algorithm: "RS256"; jws: string; keyId: string; issuer: string; jwksUri: string; audience: string }

/** Steps an auditor follows, embedded in the JSON as `verification` and written out as VERIFY.md. */
export function verificationSteps(signature: PackSignatureView | null): string[] {
  return [
    `Recompute the digest: remove generatedAt, digest, signature and verification from evidence.json, serialize the rest as JSON with object keys sorted at every level and no whitespace, and take its SHA-256. It must equal digest.value (it covers ${EVIDENCE_DIGEST_COVERS}).`,
    signature
      ? `Check V19's signature: signature.jws is a JSON Web Signature (RS256). Fetch the public keys from ${signature.jwksUri}, pick the key whose kid is ${signature.keyId || "the kid in the JWS header"}, and verify the JWS. Its payload must name aud "${signature.audience}", iss "${signature.issuer}" and the same digest value.`
      : "This pack is not signed: the server had no signing key available when it was exported. Rely on the digest and on the audit seal below, and export again once signing is available.",
    "Run `node verify-evidence.mjs evidence.json` (Node 18 or later, no packages needed) to do both checks; add `--jwks keys.json` to check offline against a saved copy of the public keys.",
    "Audit events in the pack are also covered by the workspace's tamper-evident audit seal chain when auditIntegrity.latestSeal is present: compare its sealHash with the one shown under Audit integrity in V19 or held in your own records.",
    "Every gap listed in `gaps` is evidence V19 did not have. Absent evidence is reported, never filled in.",
  ];
}

export function verifyMarkdown(pack: ReleaseEvidencePack, digest: string, signature: PackSignatureView | null): string {
  const s = pack.summary;
  return [
    `# Release evidence: ${pack.subject.repositoryFullName} @ ${pack.subject.commitSha.slice(0, 12)}`,
    "",
    `Format ${pack.format}, exported ${pack.generatedAt} from V19 (Vision XIX Labs).`,
    "",
    `- Deployments: ${s.deployments} (${s.successfulDeployments} successful; reached ${s.environmentsReached.join(", ") || "no environment"})`,
    `- Approvals: ${s.approvals}; checks passed ${s.checksPassed}, not passed ${s.checksFailed}`,
    `- Artifact digests: ${s.artifactDigests}; supply-chain checks (SBOM, provenance, signing, scans): ${s.supplyChainChecks}`,
    `- Audit events: ${s.auditEvents}`,
    `- Digest (sha256): ${digest}`,
    `- Signature: ${signature ? `RS256, key ${signature.keyId}, public keys at ${signature.jwksUri}` : "not signed"}`,
    "",
    "## Gaps",
    "",
    ...(pack.gaps.length ? pack.gaps.map((g) => `- ${g}`) : ["- None recorded."]),
    "",
    "## How to verify",
    "",
    ...verificationSteps(signature).map((step, i) => `${i + 1}. ${step}`),
    "",
    "## Files",
    "",
    "- evidence.json: the complete pack (the signed record).",
    "- timeline.csv, approvals.csv, checks.csv, artifacts.csv: the same records for spreadsheets. They are views of evidence.json and are not separately signed.",
    signature ? "- signature.jws: V19's signature over the digest (also inside evidence.json)." : "",
    "- verify-evidence.mjs: the offline verifier.",
    "",
    "This pack records what V19 observed. It is not an attestation of compliance with any standard.",
    "",
  ].filter((l, i, all) => !(l === "" && all[i - 1] === "")).join("\n");
}

/** Dependency-free Node verifier shipped inside the zip. Kept in step with evidenceDigest(). */
export const VERIFY_SCRIPT = `#!/usr/bin/env node
// Verifies a V19 release evidence pack: node verify-evidence.mjs evidence.json [--jwks keys.json]
import { readFileSync } from "node:fs";
import { createHash, createPublicKey, createVerify } from "node:crypto";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--jwks") ?? "evidence.json";
const jwksFile = args.includes("--jwks") ? args[args.indexOf("--jwks") + 1] : null;
const canon = (v) => v === null || v === undefined ? "null" : Array.isArray(v) ? "[" + v.map(canon).join(",") + "]"
  : typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}" : JSON.stringify(v);
const pack = JSON.parse(readFileSync(file, "utf8"));
const { digest, signature, verification, ...rest } = pack;
const recomputed = createHash("sha256").update(canon({ ...rest, generatedAt: null })).digest("hex");
let failed = false;
if (!digest || recomputed !== digest.value) { failed = true; console.log("FAIL digest: recomputed " + recomputed + ", pack says " + (digest && digest.value)); }
else console.log("OK   digest " + recomputed);
if (!signature) console.log("NOTE the pack is not signed");
else {
  const [h, p, sig] = signature.jws.split(".");
  const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  const jwks = jwksFile ? JSON.parse(readFileSync(jwksFile, "utf8")) : await (await fetch(signature.jwksUri)).json();
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) { failed = true; console.log("FAIL signature: key " + header.kid + " is not in the published key set"); }
  else {
    const ok = header.alg === "RS256" && createVerify("RSA-SHA256").update(h + "." + p).verify(createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sig, "base64url"));
    const claims = payload.aud === signature.audience && payload.iss === signature.issuer && payload.digest && payload.digest.value === recomputed;
    if (ok && claims) console.log("OK   signature by " + payload.iss + " (key " + header.kid + ") for " + payload.sub);
    else { failed = true; console.log("FAIL signature: " + (ok ? "the signed claims do not match this pack" : "the signature does not verify")); }
  }
}
if (Array.isArray(pack.gaps) && pack.gaps.length) console.log("GAPS " + pack.gaps.length + " (see gaps in the pack)");
process.exit(failed ? 1 : 0);
`;

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export function toCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, unknown>>): string {
  return [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";
}

export function packCsvFiles(pack: ReleaseEvidencePack): Record<string, string> {
  return {
    "timeline.csv": toCsv(["at", "kind", "summary", "ref"], pack.timeline as unknown as Array<Record<string, unknown>>),
    "approvals.csv": toCsv(["id", "environment", "status", "requestedByEmail", "requiredApprovals", "approvedBy", "createdAt", "usedAt", "usedByExecutionId"], pack.approvals.map((a) => ({ ...a, approvedBy: a.approvals.map((x) => `${x.email ?? x.userId} at ${x.at}`).join("; ") }))),
    "checks.csv": toCsv(["reportedAt", "checkKey", "checkVersion", "stage", "environment", "status", "statusReason", "artifactDigest", "runUrl"], pack.checkResults as unknown as Array<Record<string, unknown>>),
    "artifacts.csv": toCsv(["at", "digest", "environment", "recordedBy", "ref"], pack.artifacts as unknown as Array<Record<string, unknown>>),
  };
}

/** The final JSON (with signature and verification steps) and the zip that carries it. */
export async function evidencePackZip(pack: ReleaseEvidencePack, digest: string, signature: PackSignatureView | null): Promise<Buffer> {
  const json = evidenceBody(pack, digest, { signature, verification: verificationSteps(signature) });
  const chunks: Buffer[] = [];
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const collector = new PassThrough();
  collector.on("data", (chunk: Buffer) => chunks.push(chunk));
  archive.pipe(collector);
  const date = new Date(pack.generatedAt);
  archive.append(json, { name: "evidence.json", date });
  archive.append(verifyMarkdown(pack, digest, signature), { name: "VERIFY.md", date });
  for (const [name, text] of Object.entries(packCsvFiles(pack))) archive.append(text, { name, date });
  if (signature) archive.append(`${signature.jws}\n`, { name: "signature.jws", date });
  archive.append(VERIFY_SCRIPT, { name: "verify-evidence.mjs", date, mode: 0o755 });
  await new Promise<void>((resolve, reject) => {
    collector.on("finish", resolve);
    archive.on("error", reject);
    void archive.finalize();
  });
  return Buffer.concat(chunks);
}
