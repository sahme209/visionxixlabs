/**
 * POST /api/dashboard/forgejo-connection/merge-checks — runs the V19 merge
 * check now for every Forgejo / Gitea repository the workspace registered on
 * its connected server, and writes `v19/merge-check` on each open pull
 * request's head commit. The cron at /api/cron/forgejo-merge-checks runs the
 * same thing every 5 minutes.
 *
 * Session-auth, owner/admin, same-origin. Never returns the token.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { runForgejoMergeChecksForOrganization } from "@/lib/integrations/forgejo/forgejoMergeCheckRun";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number, data: object) => NextResponse.json(data, { status, headers });

export async function POST(req: NextRequest) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId) return reply(401, { ok: false, error: "auth_required" });
  if (!ctx.roles.some((role) => role === "owner" || role === "admin")) return reply(403, { ok: false, error: "connection_manager_required" });
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  try {
    const summary = await runForgejoMergeChecksForOrganization(ctx.organizationId, {
      actorUserId: ctx.sessionUserId,
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(50_000)]),
    });
    return reply(200, { ok: true, data: summary });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
