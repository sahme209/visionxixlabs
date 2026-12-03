// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { createSign, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildReleaseEvidencePack, evidenceBody } from "../releaseEvidencePack";
import { evidencePackZip, packCsvFiles, VERIFY_SCRIPT, verificationSteps, verifyMarkdown, type PackSignatureView } from "../evidencePackFiles";

const SHA = "c".repeat(40);
const { pack, digest } = buildReleaseEvidencePack({
  organizationId: "org1", repositoryFullName: "acme/web", commitSha: SHA, generatedAt: "2026-12-03T10:00:00.000Z",
  deployments: [{ id: "d1", environment: "Production", environmentTier: "prod", sourceRef: "main", triggeredByUserId: "u1", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "not_started", branchPolicyId: "bp", pullRequestUrl: null, workflowUrl: null, configDigest: "cfg", createdAt: "2026-12-03T09:00:00.000Z", completedAt: "2026-12-03T09:04:00.000Z", artifactDigest: "sha256:" + "d".repeat(64) }],
  checkResults: [{ checkKey: "=sbom", checkVersion: 1, stage: "build", status: "passed", environment: null, runUrl: null, reportedAt: "2026-12-03T08:59:00.000Z" }],
  auditEvents: [], approvals: [{ id: "a1", environment: "Production", requestedBy: "u1", requestedByEmail: "dev@bank.test", reason: "r", requiredApprovals: 1, approvals: [{ userId: "u2", at: "2026-12-03T08:58:00.000Z", email: "lead@bank.test" }], status: "used", decidedNote: null, createdAt: "2026-12-03T08:57:00.000Z", usedAt: "2026-12-03T09:00:00.000Z", usedByExecutionId: "d1" }],
});

// A real RS256 signature made the way V19 signs (credentialSigner), with its public key as a JWKS.
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: "jwk" }) as object), kid: "k1", alg: "RS256", use: "sig" };
function sign(claims: object): string {
  const input = `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" })).toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
  return `${input}.${createSign("RSA-SHA256").update(input).sign(privateKey).toString("base64url")}`;
}
const signature: PackSignatureView = { algorithm: "RS256", jws: sign({ iss: "https://v19.test/oidc", aud: "v19:release-evidence", sub: `org:org1:release-evidence:acme/web@${SHA}`, digest: { algorithm: "sha256", value: digest } }), keyId: "k1", issuer: "https://v19.test/oidc", jwksUri: "https://v19.test/oidc/jwks", audience: "v19:release-evidence" };

const dir = mkdtempSync(join(tmpdir(), "v19-evidence-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "verify-evidence.mjs"), VERIFY_SCRIPT);
writeFileSync(join(dir, "keys.json"), JSON.stringify({ keys: [jwk] }));
const verify = (body: string) => {
  writeFileSync(join(dir, "evidence.json"), body);
  return spawnSync(process.execPath, [join(dir, "verify-evidence.mjs"), join(dir, "evidence.json"), "--jwks", join(dir, "keys.json")], { encoding: "utf8" });
};

describe("evidence pack files", () => {
  it("the shipped verifier accepts an untouched signed pack", () => {
    const run = verify(evidenceBody(pack, digest, { signature, verification: verificationSteps(signature) }));
    expect(run.stdout).toContain(`OK   digest ${digest}`);
    expect(run.stdout).toContain("OK   signature by https://v19.test/oidc (key k1)");
    expect(run.status).toBe(0);
  });
  it("the verifier rejects an edited pack and a signature over other evidence", () => {
    const edited = JSON.parse(evidenceBody(pack, digest, { signature }));
    edited.approvals[0].approvals[0].email = "someone-else@bank.test";
    const tampered = verify(JSON.stringify(edited));
    expect(tampered.status).toBe(1);
    expect(tampered.stdout).toContain("FAIL digest");
    const otherSig = { ...signature, jws: sign({ iss: signature.issuer, aud: signature.audience, digest: { algorithm: "sha256", value: "0".repeat(64) } }) };
    const mismatched = verify(evidenceBody(pack, digest, { signature: otherSig }));
    expect(mismatched.status).toBe(1);
    expect(mismatched.stdout).toContain("FAIL signature: the signed claims do not match this pack");
  });
  it("states plainly when a pack is not signed", () => {
    expect(verificationSteps(null)[1]).toMatch(/not signed/);
    expect(verify(evidenceBody(pack, digest)).stdout).toContain("NOTE the pack is not signed");
    expect(verifyMarkdown(pack, digest, null)).toContain("Signature: not signed");
    expect(verifyMarkdown(pack, digest, signature)).toContain("not an attestation of compliance");
  });
  it("writes CSV views that a spreadsheet can't execute", () => {
    const csv = packCsvFiles(pack);
    expect(csv["checks.csv"]).toContain("'=sbom");
    expect(csv["approvals.csv"]).toContain("lead@bank.test at 2026-12-03T08:58:00.000Z");
    expect(csv["timeline.csv"].split("\r\n")[0]).toBe("at,kind,summary,ref");
  });
  it("zips the pack, guide, CSVs, signature and verifier", async () => {
    const zip = await evidencePackZip(pack, digest, signature);
    const path = join(dir, "pack.zip");
    writeFileSync(path, zip);
    let names: string[];
    try { names = execFileSync("unzip", ["-Z1", path], { encoding: "utf8" }).trim().split("\n").sort(); }
    catch { names = ["evidence.json", "VERIFY.md", "timeline.csv", "approvals.csv", "checks.csv", "artifacts.csv", "signature.jws", "verify-evidence.mjs"].filter((n) => zip.includes(Buffer.from(n))).sort(); }
    expect(names).toEqual(["VERIFY.md", "approvals.csv", "artifacts.csv", "checks.csv", "evidence.json", "signature.jws", "timeline.csv", "verify-evidence.mjs"]);
    expect(readFileSync(path).subarray(0, 2).toString()).toBe("PK");
  });
});
