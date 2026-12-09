/**
 * GET  /api/dashboard/forgejo-connection/rule-trials — environments V19 Code
 *      repositories deploy to, each V19 Code merge rule they set up (enforced or
 *      on trial), and 30-day trial insights (null when the records couldn't be read).
 * POST /api/dashboard/forgejo-connection/rule-trials  { environmentId, rule, trial }
 *
 * Session-auth, owner/admin; POST same-origin. Audited forgejo.rule_trial_on|off.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { isTrialRule } from "@/lib/integrations/forgejo/ruleTrials";
import { readRuleTrials, setRuleTrial, TRIAL_INSIGHT_DAYS } from "@/lib/integrations/forgejo/ruleTrialServer";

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
    return reply(200, { ok: true, data: { ...(await readRuleTrials(ctx.organizationId)), days: TRIAL_INSIGHT_DAYS } });
  } catch {
    return reply(503, { ok: false, error: "rule_trials_unavailable" });
  }
}

export async function POST(req: NextRequest) {
  const ctx = await manager();
  if ("error" in ctx) return ctx.error;
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.environmentId !== "string" || typeof body.rule !== "string" || !isTrialRule(body.rule) || typeof body.trial !== "boolean") {
    return reply(400, { ok: false, error: "invalid_payload" });
  }
  try {
    const result = await setRuleTrial(ctx, body.environmentId, body.rule, body.trial);
    if (result.ok) return reply(200, { ok: true, data: { changed: result.changed } });
    return reply(result.error === "not_found" ? 404 : 409, { ok: false, error: result.error });
  } catch {
    return reply(503, { ok: false, error: "rule_trials_unavailable" });
  }
}
