/**
 * POST /api/dashboard/forgejo-code/edit
 *   { repository, branch, path, sha, text, message, mode: "commit" | "pull", newBranch?, newPath?, remove? }
 *
 * Commits an edited file from the browser (sha null adds a new file).
 * "pull" puts the change on a new branch and opens a pull request, for any
 * member; `newPath` renames the file, `remove: true` deletes it (sha
 * required, no text); "commit" writes straight to the branch and needs a role that can
 * apply changes, and is refused on protected branches. Refused when the
 * file changed since it was opened or the new lines look like a secret.
 */

import type { NextRequest } from "next/server";
import { cleanRepoPath, cleanRef, MAX_FILE_BYTES } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { editFileFromV19 } from "@/lib/integrations/forgejo/forgejoEditing";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member", false);
  if (!action.ok) return action.response;
  const { ctx, userName, userEmail, canApply, repository, body } = action.value;
  const branch = typeof body.branch === "string" ? cleanRef(body.branch) : null;
  const path = typeof body.path === "string" ? cleanRepoPath(body.path) : null;
  const sha = body.sha === null ? null : typeof body.sha === "string" && /^[0-9a-f]{40,64}$/i.test(body.sha) ? body.sha : undefined;
  const remove = body.remove === true;
  const text = remove ? "" : typeof body.text === "string" ? body.text : null;
  const newPath = body.newPath === undefined || body.newPath === null ? null : typeof body.newPath === "string" ? cleanRepoPath(body.newPath) || undefined : undefined;
  const message = typeof body.message === "string" ? body.message.slice(0, 5000) : "";
  const mode = body.mode === "commit" || body.mode === "pull" ? body.mode : null;
  const newBranch = mode === "pull" && typeof body.newBranch === "string" ? cleanRef(body.newBranch.trim()) : null;
  if (newPath === undefined || (newPath && (remove || sha === null)) || (remove && sha === null)) return reply(400, { ok: false, error: "invalid_payload" });
  if (!branch || !path || sha === undefined || text === null || new TextEncoder().encode(text).length > MAX_FILE_BYTES || !mode || (mode === "pull" && !newBranch)) return reply(400, { ok: false, error: "invalid_payload" });
  if (mode === "commit" && !canApply) return reply(403, { ok: false, error: "forbidden_role" });
  try {
    const result = await editFileFromV19({
      organizationId: ctx.organizationId,
      userId: String(ctx.userId),
      userName,
      userEmail,
      repository,
      branch,
      path,
      sha,
      text,
      ...(newPath && newPath !== path ? { newPath } : {}),
      ...(remove ? { remove } : {}),
      message,
      mode,
      ...(newBranch ? { newBranch } : {}),
    });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.where ? { where: result.where } : {}) });
    return reply(200, { ok: true, data: { commitSha: result.commitSha, branch: result.branch, number: result.number } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
