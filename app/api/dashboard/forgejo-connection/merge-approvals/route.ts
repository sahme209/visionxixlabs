/**
 * POST /api/dashboard/forgejo-connection/merge-approvals { repository: "owner/name", number }
 *
 * Asks for approval, inside V19, to merge one pull request on the workspace's
 * own Forgejo / Gitea server. One request per environment the target branch
 * feeds; it covers the pull request's current head commit only. Approvers
 * decide in Governance (web) or Deployments → Approvals (desktop), like a
 * deploy approval. Any workspace member may ask; the asker can't approve.
 *
 * Session-auth, same-origin. Never returns the token.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { requestForgejoMergeApproval } from "@/lib/integrations/forgejo/forgejoMergeApprovals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number, data: object) => NextResponse.json(data, { status, headers });

const STATUS: Record<string, number> = {
  forgejo_not_connected: 409,
  repository_not_registered: 404,
  pull_request_not_found: 404,
  pull_request_closed: 409,
  no_rule_applies: 409,
  forgejo_auth_failed: 502,
  forgejo_api_failed: 502,
};

export async function POST(req: NextRequest) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || ctx.roles.length === 0) return reply(401, { ok: false, error: "auth_required" });
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = await req.json().catch(() => null) as { repository?: unknown; number?: unknown } | null;
  const repository = typeof body?.repository === "string" ? body.repository.trim() : "";
  const number = typeof body?.number === "number" ? body.number : NaN;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/.test(repository) || !Number.isInteger(number) || number < 1) {
    return reply(400, { ok: false, error: "invalid_payload" });
  }
  try {
    const result = await requestForgejoMergeApproval({ organizationId: ctx.organizationId, userId: String(ctx.userId), repository, number });
    if (!result.ok) return reply(STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { requests: result.requests } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
