/**
 * The auditor-facing files of a release evidence pack (pure): verification steps, an offline verifier
 * script with no dependencies, CSV views of the pack, and the zip that holds them.
 */
import { PassThrough } from "node:stream";
import { ZipArchive } from "archiver";
import { EVIDENCE_DIGEST_COVERS, evidenceBody, type ReleaseEvidencePack } from "./releaseEvidencePack";
import { slotEvidenceLine } from "@/lib/deployCalendar/slotEvidence";
import { latestComparisons, metricComparisonLine, watchActionText, watchVerificationLine } from "./watchVerification";

/** A file added to the zip beside the pack (a preview picture). `name` is the path named in the pack. */
export interface PackAttachment { name: string; data: Uint8Array }
/** Pictures put in one zip. Every picture stays listed in the pack with its SHA-256 whether or not it is in the zip. */
export const MAX_PICTURES_IN_ZIP = 60;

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
    "Pictures of the release running (previews/*.jpg), when the workspace keeps them, are named in previewVisits[].pictures[].file with their SHA-256. The digest covers those hashes, so a changed picture fails the check; the verifier checks every picture it finds beside evidence.json.",
    "Every gap listed in `gaps` is evidence V19 did not have. Absent evidence is reported, never filled in.",
  ];
}

export function verifyMarkdown(pack: ReleaseEvidencePack, digest: string, signature: PackSignatureView | null, picturesInZip?: number): string {
  const s = pack.summary;
  const inZip = picturesInZip ?? 0;
  return [
    `# Release evidence: ${pack.subject.repositoryFullName} @ ${pack.subject.commitSha.slice(0, 12)}`,
    "",
    `Format ${pack.format}, exported ${pack.generatedAt} from V19 (Vision XIX Labs).`,
    "",
    `- Deployments: ${s.deployments} (${s.successfulDeployments} successful; reached ${s.environmentsReached.join(", ") || "no environment"})`,
    `- Approvals: ${s.approvals}; checks passed ${s.checksPassed}, not passed ${s.checksFailed}`,
    `- Artifact digests: ${s.artifactDigests}; supply-chain checks (SBOM, provenance, signing, scans): ${s.supplyChainChecks}`,
    `- Looks at the release running (desktop preview window): ${s.previewVisits}; pictures kept: ${s.previewPictures}`,
    `- What each change touched when its approval was decided (V19 Reach): ${s.reachRecords ?? 0}`,
    `- Production guard decisions on guarded production environments (let through, fixes, held): ${s.guardChecks ?? 0}`,
    ...(pack.watchVerification ? [`- V19 Watch metric and log comparisons with the release before: ${watchVerificationLine(pack.watchVerification)}`] : []),
    ...(pack.deploySlots ? [`- Planned vs what happened (deploy calendar): ${slotEvidenceLine(pack.deploySlots)}`] : []),
    `- Audit events: ${s.auditEvents}`,
    `- Digest (sha256): ${digest}`,
    `- Signature: ${signature ? `RS256, key ${signature.keyId}, public keys at ${signature.jwksUri}` : "not signed"}`,
    "",
    ...(pack.v19Services ? ["## Across V19", "", ...pack.v19Services.lines.map((l) => `- ${l.name}: ${l.line}`), ""] : []),
    ...(pack.watchVerification?.readable && (pack.watchVerification.comparisons.length || pack.watchVerification.actions.length)
      ? ["## Why it stayed live or was rolled back (V19 Watch)", "", "The latest comparison of each check, and what Watch did. Every comparison is in metric-checks.csv and evidence.json.", "",
        ...latestComparisons(pack.watchVerification.comparisons).map((c) => `- ${metricComparisonLine(c)}`),
        ...pack.watchVerification.actions.map((a) => `- ${a.at}: ${a.service} in ${a.environment}: ${watchActionText(a)}.`), ""]
      : []),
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
    "- timeline.csv, approvals.csv, checks.csv, artifacts.csv, previews.csv, reach.csv, guard.csv, v19-services.csv, metric-checks.csv, watch-actions.csv, deploy-slots.csv: the same records for spreadsheets. They are views of evidence.json and are not separately signed.",
    s.previewPictures > 0 ? `- previews/: ${inZip} of the ${s.previewPictures} pictures kept with those looks${inZip < s.previewPictures ? " (the rest are listed in evidence.json with their SHA-256 and can be opened in V19)" : ""}. Each file's SHA-256 is in evidence.json.` : "",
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
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
  const jwks = jwksFile ? JSON.parse(readFileSync(jwksFile, "utf8")) : await (await fetch(signature.jwksUri, { signal: AbortSignal.timeout(15_000) })).json();
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) { failed = true; console.log("FAIL signature: key " + header.kid + " is not in the published key set"); }
  else {
    const ok = header.alg === "RS256" && createVerify("RSA-SHA256").update(h + "." + p).verify(createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sig, "base64url"));
    const claims = payload.aud === signature.audience && payload.iss === signature.issuer && payload.digest && payload.digest.value === recomputed;
    if (ok && claims) console.log("OK   signature by " + payload.iss + " (key " + header.kid + ") for " + payload.sub);
    else { failed = true; console.log("FAIL signature: " + (ok ? "the signed claims do not match this pack" : "the signature does not verify")); }
  }
}
const pictures = (Array.isArray(pack.previewVisits) ? pack.previewVisits : []).flatMap((v) => Array.isArray(v.pictures) ? v.pictures : []);
let missing = 0;
for (const picture of pictures) {
  if (typeof picture.file !== "string" || !/^previews\\/[A-Za-z0-9_-]+\\.jpg$/.test(picture.file)) { failed = true; console.log("FAIL picture: unexpected file name in the pack"); continue; }
  const path = join(dirname(file), picture.file);
  if (!existsSync(path)) { missing += 1; continue; }
  const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (actual === picture.sha256) console.log("OK   picture " + picture.file);
  else { failed = true; console.log("FAIL picture " + picture.file + ": the file does not match the SHA-256 in the pack"); }
}
if (missing) console.log("NOTE " + missing + " picture(s) named in the pack are not beside it (not exported in this zip)");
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
    "approvals.csv": toCsv(["id", "environment", "status", "requestedByEmail", "requiredApprovals", "approvedBy", "createdAt", "usedAt", "usedByExecutionId"], pack.approvals.map((a) => ({ ...a, approvedBy: a.approvals.map((x) => `${x.byAgent ? "V19 Agent on behalf of " : ""}${x.email ?? x.userId} at ${x.at}`).join("; ") }))),
    "checks.csv": toCsv(["reportedAt", "checkKey", "checkVersion", "stage", "environment", "status", "statusReason", "artifactDigest", "runUrl"], pack.checkResults as unknown as Array<Record<string, unknown>>),
    "artifacts.csv": toCsv(["at", "digest", "environment", "recordedBy", "ref"], pack.artifacts as unknown as Array<Record<string, unknown>>),
    "previews.csv": toCsv(["startedAt", "by", "actor", "host", "seconds", "buildMatch", "buildChanged", "liveCommitSha", "approvalId", "pages", "refused", "answeredStatus", "pictures", "note", "size"], pack.previewVisits.map((v) => ({ ...v, note: v.note ?? "", size: v.size ?? "desktop", pages: [...new Set(v.pages.map((p) => p.path))].join("; "), refused: v.refused.length, pictures: v.pictures.map((p) => `${p.file} sha256:${p.sha256}`).join("; ") }))),
    "guard.csv": toCsv(["at", "environment", "outcome", "by", "soakMinutes", "reason", "refusal", "rules"], (pack.productionGuard ?? []).map((g) => ({ ...g, rules: g.rules.map((r) => `${r.rule}: ${r.status}`).join("; ") }))),
    "metric-checks.csv": toCsv(["at", "environment", "service", "check", "subject", "deployment", "canaryRollout", "provider", "query", "direction", "currentFrom", "currentTo", "baselineFrom", "baselineTo", "current", "baseline", "changePercent", "verdict", "reason"], (pack.watchVerification?.comparisons ?? []).map((c) => ({ ...c, currentFrom: c.currentWindow?.from, currentTo: c.currentWindow?.to, baselineFrom: c.baselineWindow?.from, baselineTo: c.baselineWindow?.to }))),
    "watch-actions.csv": toCsv(["at", "environment", "service", "deployment", "action", "outcome", "rollbackDeployment", "detail"], (pack.watchVerification?.actions ?? []) as unknown as Array<Record<string, unknown>>),
    "deploy-slots.csv": toCsv(["sentAt", "deploymentId", "environment", "outcome", "lateByMinutes", "slotRequired", "rollback", "slotId", "slotTitle", "slotStartsAt", "slotEndsAt", "slotBookedBy"], (pack.deploySlots ?? []) as unknown as Array<Record<string, unknown>>),
    "v19-services.csv": toCsv(["service", "state", "line"], (pack.v19Services?.lines ?? []).map((l) => ({ service: l.name, state: l.state, line: l.line }))),
    "reach.csv": toCsv(["recordedAt", "approvalId", "by", "decision", "seen", "environment", "apps", "customers", "secrets", "flags", "codeAreas", "kubernetes", "dependencies", "workflows", "dockerfiles", "terraform", "terraformPlan", "commits", "lastTimes", "lastTimesWentWrong", "digest"], (pack.reach ?? []).map((r) => ({ ...r, kubernetes: r.kubernetes ?? "", dependencies: r.dependencies ?? "", workflows: r.workflows ?? "", dockerfiles: r.dockerfiles ?? "", terraform: r.terraform ?? "", terraformPlan: r.terraformPlan ?? "", commits: r.commits ?? "", apps: r.apps.join("; "), customers: r.customers.join("; "), secrets: r.secrets.join("; "), flags: r.flags.join("; "), codeAreas: r.codeAreas.join("; ") }))),
  };
}

/** The final JSON (with signature and verification steps) and the zip that carries it. */
export async function evidencePackZip(pack: ReleaseEvidencePack, digest: string, signature: PackSignatureView | null, attachments: readonly PackAttachment[] = []): Promise<Buffer> {
  // Only files the pack names go in, under the names it gives them.
  const named = new Set(pack.previewVisits.flatMap((v) => v.pictures.map((p) => p.file)));
  const pictures = attachments.filter((a) => named.has(a.name)).slice(0, MAX_PICTURES_IN_ZIP);
  const json = evidenceBody(pack, digest, { signature, verification: verificationSteps(signature) });
  const chunks: Buffer[] = [];
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const collector = new PassThrough();
  collector.on("data", (chunk: Buffer) => chunks.push(chunk));
  archive.pipe(collector);
  const date = new Date(pack.generatedAt);
  archive.append(json, { name: "evidence.json", date });
  archive.append(verifyMarkdown(pack, digest, signature, pictures.length), { name: "VERIFY.md", date });
  for (const picture of pictures) archive.append(Buffer.from(picture.data), { name: picture.name, date });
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
