/**
 * POST   /api/dashboard/forgejo-code/merge-queue { repository, number, style, headSha, deleteBranch? }
 * DELETE /api/dashboard/forgejo-code/merge-queue { repository, number }
 *
 * Adds a V19 Code pull request to its target branch's merge queue, or takes it out. Adding needs the
 * merge check to pass on the commit the person is looking at; V19 then tests it together with the
 * base and the pull requests ahead of it and merges it in order, as the person who added it. Needs a
 * role that may apply changes. Recorded in the audit trail and as a comment on the pull request.
 */

import type { NextRequest } from "next/server";
import { dequeuePull, enqueuePull, runMergeQueues } from "@/lib/integrations/forgejo/mergeQueueServer";
import { MERGE_STYLES, type MergeStyle } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "apply");
  if (!action.ok) return action.response;
  const { ctx, userName, repository, number, body } = action.value;
  const style = body.style as MergeStyle;
  const headSha = typeof body.headSha === "string" ? body.headSha : "";
  if (!MERGE_STYLES.includes(style) || !COMMIT_SHA.test(headSha)) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await enqueuePull({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number, style, headSha, deleteBranch: body.deleteBranch === true });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.reasons ? { reasons: result.reasons } : {}) });
    // Start its test now rather than on the next minute's run; a failure here only means the run picks it up.
    await runMergeQueues(ctx.organizationId).catch(() => undefined);
    return reply(200, { ok: true, data: { position: result.position } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}

export async function DELETE(req: NextRequest) {
  const action = await readAction(req, "apply");
  if (!action.ok) return action.response;
  const { ctx, userName, repository, number } = action.value;
  try {
    const result = await dequeuePull({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
