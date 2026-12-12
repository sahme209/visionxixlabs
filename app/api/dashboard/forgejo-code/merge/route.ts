/**
 * POST /api/dashboard/forgejo-code/merge { repository, number, style, headSha, deleteBranch? }
 *
 * Merges a V19 Code pull request from V19. The merge check runs again first
 * and must pass; the server still applies its branch protection and refuses
 * if the head moved since the reviewer looked. Needs a role that may apply
 * changes. Recorded in the audit trail and as a comment on the pull request.
 * Open pull requests stacked on the merged branch are moved onto its base and
 * brought up to date (restacked) before the branch is deleted.
 */

import type { NextRequest } from "next/server";
import { mergePullFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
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
    const result = await mergePullFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number, style, headSha, deleteBranch: body.deleteBranch === true });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.reasons ? { reasons: result.reasons } : {}) });
    return reply(200, { ok: true, data: { mergedSha: result.mergedSha, environments: result.environments, restacked: result.restacked, restackSummary: result.restackSummary, branchDeleted: result.branchDeleted } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
