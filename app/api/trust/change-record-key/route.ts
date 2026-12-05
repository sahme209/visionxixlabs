/**
 * GET /api/trust/change-record-key
 *
 * The public key V19 signs change records with (Ed25519), so anyone holding a
 * signed record can check it offline without V19: auditors, a customer's own
 * records system, a regulator. Public and the same for every workspace; it
 * reveals nothing about the signing key. 404 when the server has no audit
 * signing key set.
 */

import { NextResponse } from "next/server";
import { changeRecordSigner, CHANGE_RECORD_SIGNATURE_ALG } from "@/lib/integrations/forgejo/changeRecordSigning";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const signer = changeRecordSigner(process.env.AUDIT_SIGNING_KEY);
  if (!signer) {
    return NextResponse.json({ ok: false, error: "signing_key_not_set" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json(
    { ok: true, alg: CHANGE_RECORD_SIGNATURE_ALG, keyId: signer.keyId, publicKey: signer.publicKey, publicKeyPem: signer.publicKeyPem },
    { status: 200, headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
