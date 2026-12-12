/**
 * GET    /api/dashboard/forgejo-code/saved-replies
 * POST   /api/dashboard/forgejo-code/saved-replies { id?, title, body }
 * DELETE /api/dashboard/forgejo-code/saved-replies { id }
 *
 * The signed-in person's own saved replies for V19 Code comment boxes
 * (up to 100). Nobody else sees or changes them.
 */

import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { deleteReply, listSavedReplies, saveReply } from "@/lib/integrations/forgejo/collaborationStore";
import { ERROR_STATUS, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 15;

async function who() {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || ctx.roles.length === 0) return null;
  return { organizationId: ctx.organizationId, userId: String(ctx.userId) };
}

export async function GET() {
  const me = await who();
  if (!me) return reply(401, { ok: false, error: "auth_required" });
  const replies = await listSavedReplies(me.organizationId, me.userId);
  if (!replies) return reply(503, { ok: false, error: "replies_unavailable" });
  return reply(200, { ok: true, data: { replies } });
}

export async function POST(req: NextRequest) {
  const me = await who();
  if (!me) return reply(401, { ok: false, error: "auth_required" });
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.title !== "string" || typeof body.body !== "string" || (body.id !== undefined && typeof body.id !== "string")) return reply(400, { ok: false, error: "invalid_payload" });
  const result = await saveReply({ ...me, title: body.title, body: body.body, ...(typeof body.id === "string" ? { id: body.id.slice(0, 64) } : {}) });
  if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 503, { ok: false, error: result.error });
  return reply(200, { ok: true, data: { reply: result.reply } });
}

export async function DELETE(req: NextRequest) {
  const me = await who();
  if (!me) return reply(401, { ok: false, error: "auth_required" });
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.id !== "string" || !body.id || body.id.length > 64) return reply(400, { ok: false, error: "invalid_payload" });
  const result = await deleteReply({ ...me, id: body.id });
  if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 503, { ok: false, error: result.error });
  return reply(200, { ok: true });
}
