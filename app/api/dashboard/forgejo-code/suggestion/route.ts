/**
 * POST /api/dashboard/forgejo-code/suggestion { repository, number, headSha, reviewId, commentId, rootId? }
 * POST /api/dashboard/forgejo-code/suggestion { repository, number, headSha, items: [{ reviewId, commentId, rootId? }] }
 *
 * The second form applies 2 to 20 suggestions in one commit, all or
 * nothing; a refusal names the comment that caused it.
 *
 * Applies a reviewer's suggested change as one commit on the pull request's
 * branch, then resolves its conversation. Refused when the branch moved
 * since the page loaded or since the suggestion was written. Any
 * workspace member; the server's branch protection still applies.
 */

import type { NextRequest } from "next/server";
import { applySuggestionFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { applySuggestionsFromV19, MAX_BATCH_SUGGESTIONS } from "@/lib/integrations/forgejo/forgejoEditing";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const positive = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member");
  if (!action.ok) return action.response;
  const { ctx, userName, userEmail, repository, number, body } = action.value;
  const headSha = typeof body.headSha === "string" ? body.headSha : "";
  if (body.items !== undefined) {
    const items = Array.isArray(body.items) ? body.items as Array<Record<string, unknown>> : [];
    const valid = items.length >= 2 && items.length <= MAX_BATCH_SUGGESTIONS && items.every((item) => item && typeof item === "object" && positive(item.reviewId) && positive(item.commentId) && (item.rootId === undefined || positive(item.rootId)));
    if (!COMMIT_SHA.test(headSha) || !valid || new Set(items.map((item) => item.commentId)).size !== items.length) return reply(400, { ok: false, error: "invalid_payload" });
    try {
      const result = await applySuggestionsFromV19({
        organizationId: ctx.organizationId,
        userId: String(ctx.userId),
        userName,
        userEmail,
        repository,
        number,
        headSha,
        items: items.map((item) => ({ reviewId: item.reviewId as number, commentId: item.commentId as number, ...(item.rootId !== undefined ? { rootId: item.rootId as number } : {}) })),
      });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.commentId ? { commentId: result.commentId } : {}) });
      return reply(200, { ok: true, data: { commitSha: result.commitSha, applied: result.applied } });
    } catch {
      return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
    }
  }
  if (!COMMIT_SHA.test(headSha) || !positive(body.reviewId) || !positive(body.commentId) || (body.rootId !== undefined && !positive(body.rootId))) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await applySuggestionFromV19({
      organizationId: ctx.organizationId,
      userId: String(ctx.userId),
      userName,
      repository,
      number,
      headSha,
      reviewId: body.reviewId as number,
      commentId: body.commentId as number,
      ...(body.rootId !== undefined ? { rootId: body.rootId as number } : {}),
    });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { commitSha: result.commitSha } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
