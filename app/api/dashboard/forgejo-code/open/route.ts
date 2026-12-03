/**
 * POST /api/dashboard/forgejo-code/open { repository, base, head, title, body }
 *
 * Opens a pull request on the V19 Code server from V19. Refused when one is
 * already open for the same branches or the branch has nothing new.
 * Recorded in the audit trail.
 */

import type { NextRequest } from "next/server";
import { createPullFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
import { cleanRef } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member", false);
  if (!action.ok) return action.response;
  const { ctx, userName, repository, body } = action.value;
  const base = typeof body.base === "string" ? cleanRef(body.base.trim()) : null;
  const head = typeof body.head === "string" ? cleanRef(body.head.trim()) : null;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const text = typeof body.body === "string" ? body.body : "";
  if (!base || !head || base === head || title.length < 1 || title.length > 255 || text.length > 60_000) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await createPullFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, base, head, title, body: text });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.number ? { number: result.number } : {}) });
    return reply(200, { ok: true, data: { number: result.number } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
