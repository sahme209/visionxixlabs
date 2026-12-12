/**
 * POST /api/dashboard/forgejo-code/reaction { repository, subject, emoji, on }
 *
 * Gives or takes back a reaction on a V19 Code pull request, issue or
 * comment. Kept in V19 (the server only knows V19's own account).
 */

import type { NextRequest } from "next/server";
import { loadCodeWorkspace } from "@/lib/integrations/forgejo/forgejoCode";
import { toggleReaction } from "@/lib/integrations/forgejo/collaborationStore";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 15;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member", false);
  if (!action.ok) return action.response;
  const { ctx, userName, repository, body } = action.value;
  if (typeof body.subject !== "string" || typeof body.emoji !== "string" || typeof body.on !== "boolean") return reply(400, { ok: false, error: "invalid_payload" });
  const workspace = await loadCodeWorkspace(ctx.organizationId).catch(() => null);
  if (!workspace) return reply(409, { ok: false, error: "forgejo_not_connected" });
  const [owner, name] = repository.toLowerCase().split("/");
  const registered = workspace.repositories.find((repo) => repo.owner.toLowerCase() === owner && repo.name.toLowerCase() === name);
  if (!registered) return reply(404, { ok: false, error: "repository_not_registered" });
  const result = await toggleReaction({ organizationId: ctx.organizationId, repositoryId: registered.id, subject: body.subject, emoji: body.emoji, userId: String(ctx.userId), userName, on: body.on });
  if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 503, { ok: false, error: result.error });
  return reply(200, { ok: true, data: { reactions: result.reactions } });
}
