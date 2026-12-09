/**
 * GET  /api/dashboard/forgejo-connection/deploy-rule — environments V19 Code
 *      repositories deploy to, where each requires a deploy first, and the
 *      workspace's environments to choose from.
 * POST /api/dashboard/forgejo-connection/deploy-rule
 *      { environmentId, targets: string[] (≤3 environment slugs, or "preview") }
 *
 * Session-auth, owner/admin; POST same-origin. Audited forgejo.deploy_rule_changed.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { listDeployRules, setDeployRule } from "@/lib/integrations/forgejo/deployRuleServer";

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
    return reply(200, { ok: true, data: await listDeployRules(ctx.organizationId) });
  } catch {
    return reply(503, { ok: false, error: "deploy_rule_unavailable" });
  }
}

export async function POST(req: NextRequest) {
  const ctx = await manager();
  if ("error" in ctx) return ctx.error;
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.environmentId !== "string") return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await setDeployRule(ctx, body.environmentId, body.targets);
    if (result.ok) return reply(200, { ok: true, data: { changed: result.changed } });
    return reply(result.error === "not_found" ? 404 : 400, { ok: false, error: result.error });
  } catch {
    return reply(503, { ok: false, error: "deploy_rule_unavailable" });
  }
}
