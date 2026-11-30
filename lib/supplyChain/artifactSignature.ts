/**
 * Signed-artifact verification for build-once releases.
 *
 * A build-once check can require that its image digest carries a Sigstore attestation made by one
 * named CI workflow (for example GitHub's `actions/attest-build-provenance`, or `cosign attest-blob`).
 * V19 verifies the bundle itself, offline, against the Sigstore public-good trust root shipped with
 * V19: the certificate chains to Fulcio, the signature is in the Rekor transparency log, the
 * certificate identity is exactly the configured workflow, the issuer is GitHub Actions, and the
 * signed in-toto statement names this exact digest. Anything else is refused, so an image nobody
 * signed, or signed by another workflow, can never pass the check and so can never be deployed.
 */
import "server-only";
import defaultTrustedRoot from "./sigstorePublicGoodTrustedRoot.json";

export const GITHUB_ACTIONS_ISSUER = "https://token.actions.githubusercontent.com";
/** https://github.com/<owner>/<repo>/.github/workflows/<file>.yml@<ref or commit>, the certificate identity of a workflow run. */
export const SIGNER_WORKFLOW_RE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml@(refs\/(heads|tags)\/[A-Za-z0-9_][A-Za-z0-9_./-]{0,254}|[a-f0-9]{40})$/;
const MAX_BUNDLE_BYTES = 64 * 1024;

export type ArtifactSignatureResult =
  | { ok: true; signer: string; sourceRepository: string; sourceCommit: string; predicateType: string }
  | { ok: false; reason: "signature_missing" | "signature_bundle_invalid" | "signature_invalid" | "signature_subject_mismatch" | "signer_not_configured" | "signature_unavailable" };

function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("object required");
  return v as Record<string, unknown>;
}

/** https://github.com/<owner>/<repo> */
export const SOURCE_REPOSITORY_RE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** The repository a signer workflow lives in, which is the source repository unless configured otherwise. */
export function repositoryOfWorkflow(signerWorkflow: string): string | null {
  const m = /^(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/\.github\/workflows\//.exec(signerWorkflow);
  return m ? m[1] : null;
}

function utf8DER(value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > 255) throw new Error("identity too long");
  return Buffer.concat([Buffer.from(bytes.length < 128 ? [12, bytes.length] : [12, 129, bytes.length]), bytes]);
}

export async function verifyArtifactSignature(input: {
  bundle: unknown;
  digest: string;
  signerWorkflow: string;
  /** The commit the build is reported for; the certificate's signed source commit must equal it. */
  sourceCommit: string;
  /** The repository the build must come from (defaults to the signer workflow's repository). */
  sourceRepository?: string;
  trustedRoot?: unknown;
}): Promise<ArtifactSignatureResult> {
  if (!SIGNER_WORKFLOW_RE.test(input.signerWorkflow)) return { ok: false, reason: "signer_not_configured" };
  const sourceRepository = input.sourceRepository ?? repositoryOfWorkflow(input.signerWorkflow);
  if (!sourceRepository || !SOURCE_REPOSITORY_RE.test(sourceRepository) || !/^[a-f0-9]{40}$/.test(input.sourceCommit)) return { ok: false, reason: "signer_not_configured" };
  if (input.bundle === undefined || input.bundle === null) return { ok: false, reason: "signature_missing" };
  const hex = /^sha256:([a-f0-9]{64})$/.exec(input.digest)?.[1];
  if (!hex) return { ok: false, reason: "signature_subject_mismatch" };
  let raw: Record<string, unknown>;
  let statement: Record<string, unknown>;
  try {
    const json = JSON.stringify(input.bundle);
    if (!json || json.length > MAX_BUNDLE_BYTES) return { ok: false, reason: "signature_bundle_invalid" };
    raw = obj(JSON.parse(json));
    const envelope = obj(raw.dsseEnvelope);
    if (envelope.payloadType !== "application/vnd.in-toto+json" || !Array.isArray(envelope.signatures) || envelope.signatures.length !== 1) return { ok: false, reason: "signature_bundle_invalid" };
    const material = obj(raw.verificationMaterial);
    if (!Array.isArray(material.tlogEntries) || material.tlogEntries.length < 1 || material.tlogEntries.length > 4) return { ok: false, reason: "signature_bundle_invalid" };
    statement = obj(JSON.parse(Buffer.from(String(envelope.payload), "base64").toString("utf8")));
    if (statement._type !== "https://in-toto.io/Statement/v1" && statement._type !== "https://in-toto.io/Statement/v0.1") return { ok: false, reason: "signature_bundle_invalid" };
  } catch {
    return { ok: false, reason: "signature_bundle_invalid" };
  }
  try {
    const [{ bundleFromJSON }, { Verifier, toSignedEntity, toTrustMaterial }, { TrustedRoot }] = await Promise.all([
      import("@sigstore/bundle"), import("@sigstore/verify"), import("@sigstore/protobuf-specs"),
    ]);
    new Verifier(toTrustMaterial(TrustedRoot.fromJSON(input.trustedRoot ?? defaultTrustedRoot)), { ctlogThreshold: 1, tlogThreshold: 1, timestampThreshold: 1 })
      .verify(toSignedEntity(bundleFromJSON(raw)), {
        subjectAlternativeName: input.signerWorkflow,
        extensions: { issuer: GITHUB_ACTIONS_ISSUER },
        // Fulcio's GitHub claims, signed into the certificate: the build ran on this repository at this commit.
        oids: [[12, sourceRepository], [13, input.sourceCommit]].map(([suffix, value]) => ({ oid: { id: [1, 3, 6, 1, 4, 1, 57264, 1, Number(suffix)] }, value: utf8DER(String(value)) })),
      });
  } catch (err) {
    // A library that can't load is an outage, not a bad signature; everything else is invalid.
    if (err instanceof Error && /Cannot find module|ERR_MODULE_NOT_FOUND/.test(err.message)) return { ok: false, reason: "signature_unavailable" };
    return { ok: false, reason: "signature_invalid" };
  }
  // The signature is good; it must be about THIS digest.
  const subjects = Array.isArray(statement.subject) ? statement.subject : [];
  const covered = subjects.some((s) => { try { return obj(obj(s).digest).sha256 === hex; } catch { return false; } });
  if (!covered) return { ok: false, reason: "signature_subject_mismatch" };
  return { ok: true, signer: input.signerWorkflow, sourceRepository, sourceCommit: input.sourceCommit, predicateType: String(statement.predicateType ?? "") };
}
