/**
 * GET /api/v1/audit/retention — the workspace's audit retention policy, legal holds and what the next
 * retention run would remove. Read-only: retention and holds are changed in the cockpit or desktop app.
 *
 * Auth: API key with the read-only `audit:read` scope. Only the key's own workspace is readable.
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { readRetention } from "@/lib/audit/retentionServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "audit:read",
    correlationId: `v1_retention_${Date.now().toString(36)}`, route: "GET /api/v1/audit/retention",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
    return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
  }
  const out = await readRetention(auth.organizationId);
  return NextResponse.json(out.body, { status: out.status, headers: noStore });
}
