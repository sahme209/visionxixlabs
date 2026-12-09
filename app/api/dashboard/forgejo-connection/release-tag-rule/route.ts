/**
 * GET  /api/dashboard/forgejo-connection/release-tag-rule — environments V19 Code
 *      repositories deploy to, with their release tag patterns, and how the
 *      server protects those patterns on each repository right now.
 * POST /api/dashboard/forgejo-connection/release-tag-rule  { environmentId, patterns: string[] }
 *
 * Session-auth, owner/admin; POST same-origin. Saving also adds (or, for a
 * pattern no environment asks for any more, removes) V19's tag protection on
 * the server. Audited forgejo.release_tag_rule_changed, forgejo.tag_protection_*.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { listReleaseTagRules, readTagProtection, setReleaseTagRule } from "@/lib/integrations/forgejo/releaseTagRuleServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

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
    const environments = await listReleaseTagRules(ctx.organizationId);
    // The server's own rules are read live; unreadable is said, never shown as protected.
    const repositories = await readTagProtection(ctx.organizationId).catch(() => undefined);
    return reply(200, { ok: true, data: { environments, repositories: repositories === undefined ? null : repositories ?? [] } });
  } catch {
    return reply(503, { ok: false, error: "release_tag_rule_unavailable" });
  }
}

export async function POST(req: NextRequest) {
  const ctx = await manager();
  if ("error" in ctx) return ctx.error;
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const patterns = body?.patterns;
  if (!body || typeof body.environmentId !== "string" || !Array.isArray(patterns) || patterns.length > 20 || !patterns.every((pattern) => typeof pattern === "string" && pattern.length <= 100)) {
    return reply(400, { ok: false, error: "invalid_payload" });
  }
  try {
    const result = await setReleaseTagRule(ctx, body.environmentId, patterns as string[]);
    if (!result.ok) return reply(result.error === "not_found" ? 404 : 422, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { changed: result.changed, sync: result.sync } });
  } catch {
    return reply(503, { ok: false, error: "release_tag_rule_unavailable" });
  }
}
