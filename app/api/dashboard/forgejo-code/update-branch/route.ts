/**
 * POST /api/dashboard/forgejo-code/update-branch { repository, number, headSha }
 *
 * GitHub's Update branch for a V19 Code pull request: brings its branch up to
 * date with the target, by merge (or by rebase in a repository that keeps
 * linear history). Refused when the head moved since the person looked, when
 * it's already up to date, or when the target requires signed commits the
 * server wouldn't write. Needs a role that may apply changes. Audited
 * `forgejo.branch_updated` and commented on the pull request.
 */

import type { NextRequest } from "next/server";
import { updatePullFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "apply");
  if (!action.ok) return action.response;
  const { ctx, userName, repository, number, body } = action.value;
  const headSha = typeof body.headSha === "string" ? body.headSha : "";
  if (!COMMIT_SHA.test(headSha)) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await updatePullFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), userName, repository, number, headSha });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { style: result.style, behind: result.behind, newHeadSha: result.newHeadSha } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
