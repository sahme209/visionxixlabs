/**
 * POST /api/dashboard/forgejo-code/branch { repository, action: "delete" | "restore", branch, sha }
 * POST /api/dashboard/forgejo-code/branch { repository, action: "create", branch, from }
 *
 * Creates a branch from a branch, tag or commit (resolved to its commit first).
 *
 * Deletes a V19 Code branch at the exact commit the reviewer saw, or restores
 * a deleted one at that commit. Deleting refuses the default branch, protected
 * branches and branches with an open pull request. Needs a role that may apply
 * changes; both are recorded in the audit trail.
 */

import type { NextRequest } from "next/server";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { deleteBranchFromV19, restoreBranchFromV19 } from "@/lib/integrations/forgejo/forgejoHistory";
import { createBranchFromV19 } from "@/lib/integrations/forgejo/forgejoReleases";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "apply", false);
  if (!action.ok) return action.response;
  const { ctx, repository, body } = action.value;
  const kind = body.action;
  const branch = typeof body.branch === "string" ? body.branch.trim().slice(0, 255) : "";
  const sha = typeof body.sha === "string" ? body.sha : "";
  if (kind === "create") {
    const from = typeof body.from === "string" ? body.from.trim().slice(0, 255) : "";
    if (!branch || !from) return reply(400, { ok: false, error: "invalid_payload" });
    try {
      const result = await createBranchFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), repository, branch, from });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true, sha: result.sha });
    } catch {
      return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
    }
  }
  if ((kind !== "delete" && kind !== "restore") || !branch || !COMMIT_SHA.test(sha)) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const input = { organizationId: ctx.organizationId, userId: String(ctx.userId), repository, branch, sha };
    const result = kind === "delete" ? await deleteBranchFromV19(input) : await restoreBranchFromV19(input);
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
