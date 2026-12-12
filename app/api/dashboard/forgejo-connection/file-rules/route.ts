/**
 * GET  /api/dashboard/forgejo-connection/file-rules — environments V19 Code
 *      repositories deploy to, with their file rules.
 * POST /api/dashboard/forgejo-connection/file-rules
 *      { environmentId, paths: string[] (≤10 patterns), extensions: string[] (≤10), maxFileKb: number | null }
 *
 * Session-auth, owner/admin; POST same-origin. Audited forgejo.file_rules_changed.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { listFileRules, setFileRules } from "@/lib/integrations/forgejo/fileRulesServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number, data: object) => NextResponse.json(data, { status, headers });

async function manager() {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId) return { error: reply(401, { ok: false, error: "auth_required" }) };
  if (!ctx.roles.some((role) => role === "owner" || role === "admin")) return { error: reply(403, { ok: false, error: "connection_manager_required" }) };
  return { organizationId: String(ctx.organizationId), userId: String(ctx.sessionUserId) };
}

export async function GET() {
  const ctx = await manager();
  if ("error" in ctx) return ctx.error;
  try {
    return reply(200, { ok: true, data: { environments: await listFileRules(ctx.organizationId) } });
  } catch {
    return reply(503, { ok: false, error: "file_rules_unavailable" });
  }
}

export async function POST(req: NextRequest) {
  const ctx = await manager();
  if ("error" in ctx) return ctx.error;
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.environmentId !== "string") return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await setFileRules(ctx, body.environmentId, { paths: body.paths, extensions: body.extensions, maxFileKb: body.maxFileKb });
    if (result.ok) return reply(200, { ok: true, data: { changed: result.changed } });
    return reply(result.error === "not_found" ? 404 : 400, { ok: false, error: result.error });
  } catch {
    return reply(503, { ok: false, error: "file_rules_unavailable" });
  }
}
