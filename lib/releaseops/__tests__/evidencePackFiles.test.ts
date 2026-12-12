// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

describe("pictures in the evidence zip", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]);
  const sha256 = createHash("sha256").update(jpeg).digest("hex");
  const withLook = buildReleaseEvidencePack({
    organizationId: "org1", repositoryFullName: "acme/web", commitSha: SHA, generatedAt: "2026-12-03T10:00:00.000Z", deployments: [], checkResults: [], auditEvents: [],
    previewVisits: [{ id: "pv1", actor: "person", by: "lead@bank.test", host: "staging.bank.test", approvalId: "a1", startedAt: "2026-12-03T08:50:00.000Z", endedAt: "2026-12-03T08:52:00.000Z", seconds: 120, liveCommitSha: SHA, buildMatch: "same", buildChanged: false, pages: [{ path: "/", title: "", at: "2026-12-03T08:50:01.000Z" }], refused: [], answeredStatus: null,
      pictures: [{ file: "previews/pv1-1.jpg", path: "/", takenAt: "2026-12-03T08:50:03.000Z", sha256, bytes: jpeg.length, width: 1280, height: 800 }] }],
  });
  const picDir = mkdtempSync(join(tmpdir(), "v19-evidence-pictures-"));
  afterAll(() => rmSync(picDir, { recursive: true, force: true }));
  const run = () => spawnSync(process.execPath, [join(picDir, "verify-evidence.mjs"), join(picDir, "evidence.json")], { encoding: "utf8" });
  writeFileSync(join(picDir, "verify-evidence.mjs"), VERIFY_SCRIPT);
  writeFileSync(join(picDir, "evidence.json"), evidenceBody(withLook.pack, withLook.digest));

  it("the verifier checks every picture beside the pack against the hash the digest covers", () => {
    expect(run().stdout).toContain("NOTE 1 picture(s) named in the pack are not beside it");
    mkdirSync(join(picDir, "previews"));
    writeFileSync(join(picDir, "previews", "pv1-1.jpg"), jpeg);
    const ok = run();
    expect(ok.stdout).toContain("OK   picture previews/pv1-1.jpg");
    expect(ok.status).toBe(0);
    writeFileSync(join(picDir, "previews", "pv1-1.jpg"), Buffer.concat([jpeg, Buffer.from([0])]));
    const swapped = run();
    expect(swapped.stdout).toContain("FAIL picture previews/pv1-1.jpg");
    expect(swapped.status).toBe(1);
  });

  it("the verifier never opens a file outside previews/", () => {
    const edited = JSON.parse(evidenceBody(withLook.pack, withLook.digest));
    edited.previewVisits[0].pictures[0].file = "../../etc/passwd";
    writeFileSync(join(picDir, "evidence.json"), JSON.stringify(edited));
    const out = run();
    expect(out.stdout).toContain("FAIL picture: unexpected file name in the pack");
    expect(out.status).toBe(1);
  });

  it("the zip carries only pictures the pack names, and the guide and CSV list them", async () => {
    const zip = await evidencePackZip(withLook.pack, withLook.digest, null, [{ name: "previews/pv1-1.jpg", data: jpeg }, { name: "previews/other.jpg", data: jpeg }, { name: "../escape.jpg", data: jpeg }]);
    expect(zip.includes(Buffer.from("previews/pv1-1.jpg"))).toBe(true);
    expect(zip.includes(Buffer.from("previews/other.jpg"))).toBe(false);
    expect(zip.includes(Buffer.from("escape.jpg"))).toBe(false);
    expect(verifyMarkdown(withLook.pack, withLook.digest, null, 1)).toContain("previews/: 1 of the 1 pictures kept with those looks. Each file's SHA-256 is in evidence.json.");
    expect(verifyMarkdown(withLook.pack, withLook.digest, null, 0)).toContain("the rest are listed in evidence.json");
    expect(verifyMarkdown(pack, digest, null)).not.toContain("previews/:");
    expect(packCsvFiles(withLook.pack)["previews.csv"]).toContain(`previews/pv1-1.jpg sha256:${sha256}`);
  });

  it("carries what the person said they checked into the timeline and previews.csv, only when they wrote it", () => {
    const visit = withLook.pack.previewVisits[0]!;
    const noted = buildReleaseEvidencePack({ organizationId: "org1", repositoryFullName: "acme/web", commitSha: SHA, generatedAt: "2026-12-03T10:00:00.000Z", deployments: [], checkResults: [], auditEvents: [], previewVisits: [{ ...visit, note: "checkout totals with tax" }] });
    expect(noted.pack.timeline.find((t) => t.kind === "preview.visited")!.summary).toMatch(/; checked: checkout totals with tax$/);
    const csv = packCsvFiles(noted.pack)["previews.csv"]!;
    expect(csv.split(/\r?\n/)[0]).toMatch(/,note,size$/);
    expect(csv).toContain("checkout totals with tax");
    expect(JSON.parse(evidenceBody(withLook.pack, withLook.digest)).previewVisits[0]).not.toHaveProperty("note");
    expect(noted.digest).not.toBe(withLook.digest);
  });
});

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
    catch { names = ["evidence.json", "VERIFY.md", "timeline.csv", "approvals.csv", "checks.csv", "deploy-slots.csv", "artifacts.csv", "previews.csv", "reach.csv", "guard.csv", "v19-services.csv", "metric-checks.csv", "watch-actions.csv", "signature.jws", "verify-evidence.mjs"].filter((n) => zip.includes(Buffer.from(n))).sort(); }
    expect(names).toEqual(["VERIFY.md", "approvals.csv", "artifacts.csv", "checks.csv", "deploy-slots.csv", "evidence.json", "guard.csv", "metric-checks.csv", "previews.csv", "reach.csv", "signature.jws", "timeline.csv", "v19-services.csv", "verify-evidence.mjs", "watch-actions.csv"]);
    expect(readFileSync(path).subarray(0, 2).toString()).toBe("PK");
  });
});
