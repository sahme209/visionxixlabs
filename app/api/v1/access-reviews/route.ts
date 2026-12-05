/**
 * GET /api/v1/access-reviews            — access review campaigns with progress
 * GET /api/v1/access-reviews?id=<id>    — one completed campaign's certification report: every member's
 *                                         access, the reviewer's decision and what was applied, with its
 *                                         SHA-256 digest and V19's RS256 signature (verify at <issuer>/jwks)
 *
 * Auth: API key with the read-only `audit:read` scope. Only the key's own workspace is readable.
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { readAccessReviews } from "@/lib/iam/accessGovernanceHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "audit:read",
    correlationId: `v1_review_${Date.now().toString(36)}`, route: "GET /api/v1/access-reviews",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
    return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
  }
  const p = new URLSearchParams();
  const id = req.nextUrl.searchParams.get("id");
  if (id) { p.set("id", id); p.set("format", "json"); }
  // An audit:read key reads like an admin; it can't change anything.
  const out = await readAccessReviews({ organizationId: auth.organizationId, userId: `api_key:${auth.apiKeyId}`, isAdmin: true }, p);
  return NextResponse.json(out.body, { status: out.status, headers: noStore });
}
