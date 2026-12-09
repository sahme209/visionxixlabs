/**
 * GET  /api/dashboard/forgejo-connection/commit-rules — environments V19 Code
 *      repositories deploy to, with their review and commit rules.
 * POST /api/dashboard/forgejo-connection/commit-rules
 *      { environmentId, approvals: 1..6, message: null | "ticket" | "conventional", domains: string[] (≤5) }
 *
 * Session-auth, owner/admin; POST same-origin. Audited forgejo.commit_rules_changed.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { parseCommitRuleInput } from "@/lib/integrations/forgejo/commitRules";
import { listCommitRules, setCommitRules } from "@/lib/integrations/forgejo/commitRulesServer";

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
    return reply(200, { ok: true, data: { environments: await listCommitRules(ctx.organizationId) } });
  } catch {
    return reply(503, { ok: false, error: "commit_rules_unavailable" });
  }
}

export async function POST(req: NextRequest) {
  const ctx = await manager();
  if ("error" in ctx) return ctx.error;
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.environmentId !== "string") return reply(400, { ok: false, error: "invalid_payload" });
  const parsed = parseCommitRuleInput({ approvals: body.approvals, message: body.message, domains: body.domains });
  if (!parsed.ok) return reply(400, { ok: false, error: parsed.error });
  try {
    const result = await setCommitRules(ctx, body.environmentId, parsed.settings);
    return result.ok ? reply(200, { ok: true, data: { changed: result.changed } }) : reply(404, { ok: false, error: result.error });
  } catch {
    return reply(503, { ok: false, error: "commit_rules_unavailable" });
  }
}
