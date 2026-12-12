/**
 * POST /api/dashboard/forgejo-code/review-request { repository, number, action: "request" | "remove" | "owners", logins? }
 *
 * Asks people on the server for a review of a V19 Code pull request (or
 * withdraws the request). "owners" asks every code owner who hasn't been
 * asked or reviewed yet. Recorded in the audit trail.
 */

import type { NextRequest } from "next/server";
import { requestReviewFromV19 } from "@/lib/integrations/forgejo/reviewRequestServer";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member");
  if (!action.ok) return action.response;
  const { ctx, repository, number, body } = action.value;
  const kind = body.action === "request" || body.action === "remove" || body.action === "owners" ? body.action : null;
  const logins = Array.isArray(body.logins) ? body.logins.filter((login): login is string => typeof login === "string").slice(0, 16) : [];
  if (!kind || (kind !== "owners" && logins.length === 0)) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await requestReviewFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), repository, number, action: kind, logins });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { logins: result.logins } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
