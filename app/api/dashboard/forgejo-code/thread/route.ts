/**
 * POST /api/dashboard/forgejo-code/thread { repository, number, reviewId, rootId, resolved }
 *
 * Resolves or reopens a review conversation on a pull request's diff. The
 * server has no API for this, so V19 keeps the state in its audit trail,
 * with who did it and when. Any workspace member.
 */

import type { NextRequest } from "next/server";
import { setThreadResolvedFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member");
  if (!action.ok) return action.response;
  const { ctx, repository, number, body } = action.value;
  const reviewId = typeof body.reviewId === "number" ? body.reviewId : NaN;
  const rootId = typeof body.rootId === "number" ? body.rootId : NaN;
  if (!Number.isInteger(reviewId) || reviewId < 1 || !Number.isInteger(rootId) || rootId < 1 || typeof body.resolved !== "boolean") return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await setThreadResolvedFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), repository, number, reviewId, rootId, resolved: body.resolved });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
