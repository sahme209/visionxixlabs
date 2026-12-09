/**
 * POST   /api/dashboard/forgejo-code/auto-merge { repository, number, style, headSha, deleteBranch?, viaQueue? }
 * DELETE /api/dashboard/forgejo-code/auto-merge { repository, number }
 *
 * Merge when ready for a V19 Code pull request: switched on for the commit the person is looking at,
 * V19 merges it as them (or adds it to the merge queue) once V19's merge check passes on that exact
 * commit; a new push, closing it or two weeks switch it off. Needs a role that may apply changes.
 * Recorded in the audit trail and as a comment on the pull request.
 */

import type { NextRequest } from "next/server";
import { disableAutoMerge, enableAutoMerge, runMergeQueues } from "@/lib/integrations/forgejo/mergeQueueServer";
import { MERGE_STYLES, type MergeStyle } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const STATUS: Record<string, number> = { ...ERROR_STATUS, auto_merge_on: 409, already_queued: 409, too_many_waiting: 429, not_waiting: 409, migration_pending: 503 };

export async function POST(req: NextRequest) {
  const action = await readAction(req, "apply");
  if (!action.ok) return action.response;
  const { ctx, userName, repository, number, body } = action.value;
  const style = body.style as MergeStyle;
  const headSha = typeof body.headSha === "string" ? body.headSha : "";
  if (!MERGE_STYLES.includes(style) || !COMMIT_SHA.test(headSha)) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await enableAutoMerge({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number, style, headSha, deleteBranch: body.deleteBranch === true, viaQueue: body.viaQueue === true });
    if (!result.ok) return reply(STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.reasons ? { reasons: result.reasons } : {}) });
    // Look at once rather than on the next minute's run; a failure here only means the run picks it up.
    await runMergeQueues(ctx.organizationId).catch(() => undefined);
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}

export async function DELETE(req: NextRequest) {
  const action = await readAction(req, "apply");
  if (!action.ok) return action.response;
  const { ctx, userName, repository, number } = action.value;
  try {
    const result = await disableAutoMerge({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number });
    if (!result.ok) return reply(STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
