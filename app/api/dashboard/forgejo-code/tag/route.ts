/**
 * POST /api/dashboard/forgejo-code/tag { repository, tag, target, message? }
 *
 * Creates a tag at the commit a branch, tag or SHA points to (annotated when a
 * message is given). Refuses names git doesn't allow and tags that exist.
 * Needs a role that may apply changes; recorded in the audit trail.
 */

import type { NextRequest } from "next/server";
import { createTagFromV19 } from "@/lib/integrations/forgejo/forgejoReleases";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "apply", false);
  if (!action.ok) return action.response;
  const { ctx, repository, body } = action.value;
  const tag = typeof body.tag === "string" ? body.tag.trim().slice(0, 255) : "";
  const target = typeof body.target === "string" ? body.target.trim().slice(0, 255) : "";
  const message = typeof body.message === "string" ? body.message.slice(0, 10_000) : "";
  if (!tag || !target) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await createTagFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), repository, tag, target, message });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, sha: result.sha });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
