import "server-only";

/**
 * Signs a release evidence pack's digest with V19's published OIDC signing key (RS256), so an auditor can
 * verify the pack came from V19 and was not edited, using only the pack and the public keys at
 * `<issuer>/jwks`. The token's audience is `v19:release-evidence` and it carries no expiry: no cloud
 * trust policy accepts that audience, so a pack signature can never be exchanged for cloud access.
 */
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { EVIDENCE_PACK_FORMAT } from "./releaseEvidencePack";

export const EVIDENCE_SIGNATURE_AUDIENCE = "v19:release-evidence";

export interface EvidenceSignature { algorithm: "RS256"; jws: string; keyId: string; issuer: string; jwksUri: string; audience: string }

export function evidenceSubject(organizationId: string, repositoryFullName: string, commitSha: string): string {
  return `org:${organizationId}:release-evidence:${repositoryFullName}@${commitSha.toLowerCase()}`;
}

/** Null when the signing key isn't available (no field encryption configured); the pack says so as a gap. */
export async function signEvidenceDigest(input: { organizationId: string; repositoryFullName: string; commitSha: string; digest: string; now?: Date }): Promise<EvidenceSignature | null> {
  const issuer = issuerUrl();
  const claims = {
    iss: issuer, sub: evidenceSubject(input.organizationId, input.repositoryFullName, input.commitSha), aud: EVIDENCE_SIGNATURE_AUDIENCE,
    iat: Math.floor((input.now ?? new Date()).getTime() / 1000), format: EVIDENCE_PACK_FORMAT, digest: { algorithm: "sha256", value: input.digest },
  };
  const jws = await signDeployToken(claims).catch(() => null);
  if (!jws) return null;
  let keyId = "";
  try { keyId = String(JSON.parse(Buffer.from(jws.split(".")[0], "base64url").toString("utf8")).kid ?? ""); } catch { /* left empty */ }
  return { algorithm: "RS256", jws, keyId, issuer, jwksUri: `${issuer}/jwks`, audience: EVIDENCE_SIGNATURE_AUDIENCE };
}
