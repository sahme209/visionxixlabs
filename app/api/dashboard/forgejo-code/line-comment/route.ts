/**
 * POST /api/dashboard/forgejo-code/line-comment { repository, number, headSha, path, side, line, startLine?, body }
 *
 * `startLine` (new side only) makes it a comment on lines startLine..line,
 * up to 100 lines; a suggestion in it replaces all of them.
 *
 * Comments on one line of a V19 Code pull request's diff, from V19. Refused
 * when the pull request moved on since the reviewer loaded it, so a comment
 * never lands on the wrong line. Recorded in the audit trail.
 */

import type { NextRequest } from "next/server";
import { lineCommentFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
import { cleanRepoPath } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member");
  if (!action.ok) return action.response;
  const { ctx, userName, repository, number, body } = action.value;
  const text = typeof body.body === "string" ? body.body.trim() : "";
  const headSha = typeof body.headSha === "string" ? body.headSha : "";
  const path = typeof body.path === "string" ? cleanRepoPath(body.path) : null;
  const side = body.side === "old" ? "old" : body.side === "new" ? "new" : null;
  const line = typeof body.line === "number" ? body.line : NaN;
  const startLine = body.startLine === undefined || body.startLine === null ? undefined : typeof body.startLine === "number" && Number.isInteger(body.startLine) && body.startLine >= 1 && body.startLine <= line ? body.startLine : NaN;
  if (Number.isNaN(startLine) || (startLine !== undefined && side !== "new")) return reply(400, { ok: false, error: "invalid_payload" });
  if (text.length < 1 || text.length > 20_000 || !COMMIT_SHA.test(headSha) || !path || !side || !Number.isInteger(line) || line < 1 || line > 1_000_000) {
    return reply(400, { ok: false, error: "invalid_payload" });
  }
  try {
    const result = await lineCommentFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number, headSha, path, side, line, ...(startLine !== undefined && startLine < line ? { startLine } : {}), body: text });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { reviewId: result.reviewId } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
