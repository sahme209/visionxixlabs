import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey, type AuthSuccess } from "@/lib/security/authenticateApiKey";
import type { RequiredScope } from "@/lib/security/apiKeyScope";

export const noStore = { "Cache-Control": "private, no-store" };

/** Authenticate a /api/v1/changes request, or return the response to send. */
export async function changeApiAuth(req: NextRequest, scope: RequiredScope, route: string): Promise<AuthSuccess | NextResponse> {
  const auth = await authenticateApiKey({ authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: scope, correlationId: `v1_changes_${Date.now().toString(36)}`, route });
  if (auth.ok) return auth;
  const headers: Record<string, string> = { ...noStore };
  if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
  return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
}

/** Read a bounded JSON body. */
export async function readJson(req: NextRequest, maxBytes: number): Promise<{ ok: true; value: unknown } | NextResponse> {
  const text = await req.text();
  if (text.length > maxBytes) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  try { return { ok: true, value: JSON.parse(text) }; } catch { return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: noStore }); }
}
