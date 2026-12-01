/** OpenID discovery for V19's deploy-credential issuer (read by AWS, Azure and GCP when they verify a token). */
import { NextResponse } from "next/server";
import { issuerUrl } from "@/lib/credentials/deployToken";

export const dynamic = "force-dynamic";

export function GET(): NextResponse {
  const issuer = issuerUrl();
  return NextResponse.json({
    issuer,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ["id_token"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    claims_supported: ["iss", "sub", "aud", "iat", "nbf", "exp", "jti", "environment", "tier", "repository", "deployment_id", "actor", "v19_org"],
  }, { headers: { "Cache-Control": "public, max-age=300" } });
}
