/**
 * /api/dashboard/forgejo-connection — the workspace's self-hosted Forgejo / Gitea server.
 *
 * GET    → connection status (never the token).
 * PUT    → { baseUrl, token }: validate against /api/v1/version + /api/v1/user, then save encrypted.
 * DELETE → revoke.
 *
 * Session-auth, owner/admin only, same-origin for writes.
 */

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readBoundedRequestJson } from "@/lib/api/readBoundedRequestJson";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import {
  ForgejoConnectionError,
  readForgejoConnectionStatus,
  revokeForgejoConnection,
  saveForgejoConnection,
} from "@/lib/integrations/forgejo/forgejoConnection";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number, data: object) => NextResponse.json(data, { status, headers });

const putSchema = z.object({
  baseUrl: z.string().trim().min(1).max(512),
  token: z.string().trim().regex(/^[!-~]{1,4096}$/),
}).strict();

const PUBLIC_ERRORS = new Set([
  "forgejo_url_invalid", "forgejo_https_url_required", "forgejo_origin_only_required",
  "forgejo_private_host_blocked", "forgejo_host_not_allowed", "forgejo_auth_failed", "forgejo_api_failed",
  "governance_enrolled_connection_increase", "forgejo_connection_changed",
]);

async function authorize(write: boolean, req: NextRequest) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId) return reply(401, { ok: false, error: "auth_required" });
  if (!ctx.roles.some((role) => role === "owner" || role === "admin")) return reply(403, { ok: false, error: "connection_manager_required" });
  if (write && !isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  return { organizationId: ctx.organizationId, userId: ctx.sessionUserId };
}

export async function GET(req: NextRequest) {
  const scope = await authorize(false, req);
  if (scope instanceof NextResponse) return scope;
  try {
    return reply(200, { ok: true, data: await readForgejoConnectionStatus(scope.organizationId) });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}

export async function PUT(req: NextRequest) {
  const scope = await authorize(true, req);
  if (scope instanceof NextResponse) return scope;
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(25_000)]);
  const parsed = putSchema.safeParse(await readBoundedRequestJson(req, signal, 8_192).catch(() => null));
  if (!parsed.success) return reply(400, { ok: false, error: "invalid_payload", hint: "Send { baseUrl, token }." });
  try {
    const data = await saveForgejoConnection({ ...scope, ...parsed.data, signal });
    return reply(200, { ok: true, data });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (error instanceof ForgejoConnectionError || PUBLIC_ERRORS.has(code)) {
      return reply(code === "forgejo_connection_changed" || code === "governance_enrolled_connection_increase" ? 409 : 400,
        { ok: false, error: code });
    }
    return reply(503, { ok: false, error: "forgejo_connection_failed" });
  }
}

export async function DELETE(req: NextRequest) {
  const scope = await authorize(true, req);
  if (scope instanceof NextResponse) return scope;
  try {
    await revokeForgejoConnection(scope.organizationId, scope.userId);
    return reply(200, { ok: true, data: { disconnected: true } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_failed" });
  }
}
