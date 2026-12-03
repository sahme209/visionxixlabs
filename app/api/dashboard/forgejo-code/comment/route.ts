/**
 * POST /api/dashboard/forgejo-code/comment { repository, number, body }
 *
 * Comments on a V19 Code pull request from V19. Posted with V19's account,
 * starting with the commenter's name, and recorded in the audit trail.
 */

import type { NextRequest } from "next/server";
import { commentFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member");
  if (!action.ok) return action.response;
  const { ctx, userName, repository, number, body } = action.value;
  const text = typeof body.body === "string" ? body.body.trim() : "";
  if (text.length < 1 || text.length > 20_000) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await commentFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number, body: text });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { id: result.id } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
