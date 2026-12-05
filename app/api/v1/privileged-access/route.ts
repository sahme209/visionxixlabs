/**
 * GET /api/v1/privileged-access?limit=
 *
 * Time-limited privileged access grants for auditors and SIEM tools: who asked for which role, why, who
 * approved it, when it started and ended, and whether break-glass use was reviewed. Newest first.
 * Read-only: API keys can never ask for, approve or use an elevation.
 *
 * Auth: API key with the read-only `audit:read` scope. Only the key's own workspace is readable.
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { privilegedAccess } from "@/lib/iam/accessGovernanceServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "audit:read",
    correlationId: `v1_pam_${Date.now().toString(36)}`, route: "GET /api/v1/privileged-access",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
    return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
  }
  const raw = req.nextUrl.searchParams.get("limit");
  const limit = raw === null ? 200 : Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return NextResponse.json({ ok: false, error: "limit_invalid", hint: "1 to 500" }, { status: 400, headers: noStore });
  try {
    const [policy, grants] = await Promise.all([privilegedAccess.getPolicy(auth.organizationId), privilegedAccess.list(auth.organizationId, { limit })]);
    return NextResponse.json({ ok: true, data: { policy, grants } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "privileged_access_unavailable" }, { status: 503, headers: noStore });
  }
}
