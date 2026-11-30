import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { verifyArtifactSignature } from "../artifactSignature";

// Genuine upstream GitHub artifact attestation and the trust root valid when it was made.
const bundle = JSON.parse(readFileSync(new URL("../../releaseops/ecsReleaseV2/__tests__/fixtures/reusable-workflow-attestation.sigstore.json", import.meta.url), "utf8"));
const trustedRoot = JSON.parse(readFileSync(new URL("../../releaseops/ecsReleaseV2/__tests__/fixtures/trusted_root.json", import.meta.url), "utf8"));
const signer = "https://github.com/github/artifact-attestations-workflows/.github/workflows/attest.yml@09b495c3f12c7881b3cc17209a327792065c1a1d";
const digest = "sha256:49a3aa6075e0f49f82843e74b5baa614ad2a588e6675612bf108a0a008c5ac25";
// The fixture was built by a reusable workflow for malancas/attest-demo at this commit.
const source = { sourceCommit: "95baf27389e83e6a5c48f42e190d48d7abcea19e", sourceRepository: "https://github.com/malancas/attest-demo" };
const verify = (over: Partial<Parameters<typeof verifyArtifactSignature>[0]> = {}) => verifyArtifactSignature({ bundle, digest, signerWorkflow: signer, trustedRoot, ...source, ...over });

describe("verifyArtifactSignature", () => {
  it("accepts a real Sigstore attestation by the configured workflow for this digest", async () => {
    expect(await verify()).toEqual({ ok: true, signer, ...source, predicateType: "https://slsa.dev/provenance/v1" });
  });
  it("refuses another signer, even a very similar one", async () => {
    expect(await verify({ signerWorkflow: signer.replace("09b495c3", "19b495c3") })).toEqual({ ok: false, reason: "signature_invalid" });
    expect(await verify({ signerWorkflow: "https://github.com/acme/app/.github/workflows/release.yml@refs/heads/main" })).toEqual({ ok: false, reason: "signature_invalid" });
  });
  it("binds the signature to the commit and repository it was built from", async () => {
    // Replaying a genuine bundle for another commit, or for any repository using a shared workflow, fails.
    expect(await verify({ sourceCommit: "a".repeat(40) })).toEqual({ ok: false, reason: "signature_invalid" });
    expect(await verify({ sourceRepository: "https://github.com/acme/web" })).toEqual({ ok: false, reason: "signature_invalid" });
    // Without an explicit source repository, it must be the signer workflow's own repository.
    expect(await verify({ sourceRepository: undefined })).toEqual({ ok: false, reason: "signature_invalid" });
  });
  it("refuses a valid signature over different bytes", async () => {
    expect(await verify({ digest: `sha256:${"0".repeat(64)}` })).toEqual({ ok: false, reason: "signature_subject_mismatch" });
  });
  it("refuses a tampered statement", async () => {
    const tampered = structuredClone(bundle);
    const st = JSON.parse(Buffer.from(tampered.dsseEnvelope.payload, "base64").toString());
    st.subject[0].digest.sha256 = "0".repeat(64);
    tampered.dsseEnvelope.payload = Buffer.from(JSON.stringify(st)).toString("base64");
    expect(await verify({ bundle: tampered, digest: `sha256:${"0".repeat(64)}` })).toEqual({ ok: false, reason: "signature_invalid" });
  });
  it("refuses a missing or malformed bundle and an unconfigured signer", async () => {
    expect(await verify({ bundle: undefined })).toEqual({ ok: false, reason: "signature_missing" });
    expect(await verify({ bundle: { hello: "world" } })).toEqual({ ok: false, reason: "signature_bundle_invalid" });
    expect(await verify({ signerWorkflow: "anyone" })).toEqual({ ok: false, reason: "signer_not_configured" });
  });
  it("refuses with a trust root that does not include the signing authorities", async () => {
    const shipped = JSON.parse(readFileSync(new URL("../sigstorePublicGoodTrustedRoot.json", import.meta.url), "utf8"));
    const noCa = { ...shipped, certificateAuthorities: [] };
    expect(await verify({ trustedRoot: noCa })).toEqual({ ok: false, reason: "signature_invalid" });
  });
});
