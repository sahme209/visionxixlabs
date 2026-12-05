/**
 * POST /api/dashboard/forgejo-code/release
 *   { repository, action: "notes", tag, target }                       → generated "What's changed" notes
 *   { repository, action: "create", tag, target, name, body, draft, prerelease }
 *   { repository, action: "publish" | "delete", id }
 *
 * Releases made from V19. A new tag is created at the commit the target points
 * to now. Deleting a release keeps its tag. Needs a role that may apply
 * changes; every change is recorded in the audit trail.
 */

import type { NextRequest } from "next/server";
import { changeReleaseFromV19, createReleaseFromV19, draftReleaseNotes } from "@/lib/integrations/forgejo/forgejoReleases";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

export async function POST(req: NextRequest) {
  const action = await readAction(req, "apply", false);
  if (!action.ok) return action.response;
  const { ctx, repository, body } = action.value;
  const base = { organizationId: ctx.organizationId, userId: String(ctx.userId), repository };
  const kind = body.action;
  try {
    if (kind === "notes" || kind === "create") {
      const tag = text(body.tag, 255).trim();
      const target = text(body.target, 255).trim();
      if (!tag || !target) return reply(400, { ok: false, error: "invalid_payload" });
      if (kind === "notes") {
        const result = await draftReleaseNotes({ ...base, tag, target, prerelease: body.prerelease === true });
        if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
        return reply(200, { ok: true, notes: result.notes, previousTag: result.previousTag });
      }
      const result = await createReleaseFromV19({ ...base, tag, target, name: text(body.name, 300), body: text(body.body, 100_000), draft: body.draft === true, prerelease: body.prerelease === true });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true, id: result.id });
    }
    if (kind === "publish" || kind === "delete") {
      const id = typeof body.id === "number" && Number.isInteger(body.id) && body.id > 0 ? body.id : 0;
      if (!id) return reply(400, { ok: false, error: "invalid_payload" });
      const result = await changeReleaseFromV19({ ...base, id, action: kind });
      if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
      return reply(200, { ok: true });
    }
    return reply(400, { ok: false, error: "invalid_payload" });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
