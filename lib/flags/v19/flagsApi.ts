import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey, type AuthSuccess } from "@/lib/security/authenticateApiKey";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import type { RequiredScope } from "@/lib/security/apiKeyScope";
import { canChangeFlags } from "./flagsHttp";
import type { FlagsCaller } from "./flagStore";

export const noStore = { "Cache-Control": "private, no-store" };

/** Authenticate a V19 Flags API or OFREP request, or return the response to send. */
export async function flagsApiAuth(req: NextRequest, scope: RequiredScope, route: string): Promise<AuthSuccess | NextResponse> {
  // OFREP providers send the key as a bearer token or in X-API-Key.
  const header = req.headers.get("authorization") ?? (req.headers.get("x-api-key") ? `Bearer ${req.headers.get("x-api-key")}` : null);
  const auth = await authenticateApiKey({ authorizationHeader: header, sourceIp: clientIp(req) ?? null, requiredScope: scope, correlationId: `v19_flags_${Date.now().toString(36)}`, route });
  if (auth.ok) return auth;
  const headers: Record<string, string> = { ...noStore };
  if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
  return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
}

/** The key's owner as the person changing flags: their current role decides, and they are the requester. */
export async function keyOwnerCaller(auth: AuthSuccess): Promise<FlagsCaller | NextResponse> {
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return NextResponse.json({ ok: false, error: "api_key_owner_unavailable" }, { status: 503, headers: noStore });
  if (!owner) return NextResponse.json({ ok: false, error: "api_key_owner_not_member", detail: "The key must belong to a current member of this workspace." }, { status: 409, headers: noStore });
  return { organizationId: auth.organizationId, userId: owner.userId, canChange: canChangeFlags([owner.role]) };
}

/** Read a bounded JSON object body. */
export async function readObject(req: NextRequest, maxBytes = 64_000): Promise<Record<string, unknown> | NextResponse> {
  const text = await req.text();
  if (text.length > maxBytes) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  try {
    const v = text ? JSON.parse(text) : {};
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch { /* fall through */ }
  return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: noStore });
}

/** The environment an evaluation is for: X-V19-Environment header, or ?environment=. */
export function environmentOf(req: NextRequest): string | null {
  const v = req.headers.get("x-v19-environment") ?? req.nextUrl.searchParams.get("environment");
  return v && /^[a-z0-9][a-z0-9-]{0,62}$/.test(v) ? v : null;
}
