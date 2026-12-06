/**
 * /api/dashboard/forgejo-move: move a registered GitHub repository to V19 Code, or rehearse it.
 *
 * GET  (no repository) → the registered GitHub repositories a move can start from.
 * GET  ?repository=owner/name&mode=rehearsal|move[&targetOwner=&targetName=] → what it would do and whether it can start.
 * POST { repository, mode, targetOwner?, targetName?, githubToken?, verifyOnly? } → copy, check and (move) protect,
 *      register and mirror back to GitHub. The GitHub token for the mirror goes to the workspace's own server; V19 doesn't keep it.
 *
 * Session-auth, owners and admins only, same-origin for writes.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { listMovableRepositories, planRepoMove, runRepoMove } from "@/lib/integrations/forgejo/repoMoveRun";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number, data: object) => NextResponse.json(data, { status, headers });
const REPOSITORY = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/;

const STATUS: Record<string, number> = {
  repository_not_registered: 404, github_not_connected: 409, forgejo_not_connected: 409, github_unavailable: 502,
  invalid_target: 422, not_ready: 409, github_token_required: 422, governance_enrolled: 409, copy_still_running: 202,
  copy_not_found: 404, copy_differs: 409, forgejo_auth_failed: 502, forgejo_not_found: 404, forgejo_write_denied: 403, forgejo_conflict: 409, forgejo_api_failed: 502,
};

async function authorize(req: NextRequest, write: boolean) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId) return reply(401, { ok: false, error: "auth_required" });
  if (!ctx.roles.some((role) => role === "owner" || role === "admin")) return reply(403, { ok: false, error: "owner_or_admin_required" });
  if (write && !isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  return { organizationId: String(ctx.organizationId), userId: String(ctx.userId) };
}

const target = z.string().trim().max(100).optional();
const postSchema = z.object({
  repository: z.string().regex(REPOSITORY),
  mode: z.enum(["rehearsal", "move"]),
  targetOwner: target,
  targetName: target,
  githubToken: z.string().trim().regex(/^[!-~]{20,255}$/).optional(),
  verifyOnly: z.boolean().optional(),
}).strict();

export async function GET(req: NextRequest) {
  const scope = await authorize(req, false);
  if (scope instanceof NextResponse) return scope;
  const params = req.nextUrl.searchParams;
  if (!params.has("repository")) {
    try {
      return reply(200, { ok: true, data: { repositories: await listMovableRepositories(scope.organizationId) } });
    } catch {
      return reply(503, { ok: false, error: "move_unavailable" });
    }
  }
  const match = REPOSITORY.exec(params.get("repository") ?? "");
  const mode = params.get("mode") === "move" ? "move" : "rehearsal";
  if (!match) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const planned = await planRepoMove({ organizationId: scope.organizationId, owner: match[1]!, name: match[2]!, mode, targetOwner: params.get("targetOwner") ?? undefined, targetName: params.get("targetName") ?? undefined });
    if (!planned.ok) return reply(STATUS[planned.error] ?? 502, { ok: false, error: planned.error });
    return reply(200, { ok: true, data: planned.plan });
  } catch {
    return reply(503, { ok: false, error: "move_unavailable" });
  }
}

export async function POST(req: NextRequest) {
  const scope = await authorize(req, true);
  if (scope instanceof NextResponse) return scope;
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply(400, { ok: false, error: "invalid_payload" });
  const [, owner, name] = REPOSITORY.exec(parsed.data.repository)!;
  try {
    const done = await runRepoMove({ ...scope, owner: owner!, name: name!, mode: parsed.data.mode, targetOwner: parsed.data.targetOwner || undefined, targetName: parsed.data.targetName || undefined, githubMirrorToken: parsed.data.githubToken, verifyOnly: parsed.data.verifyOnly });
    if (!done.ok) return reply(STATUS[done.error] ?? 502, { ok: false, error: done.error, ...(done.comparison ? { comparison: done.comparison } : {}) });
    return reply(200, { ok: true, data: done.result });
  } catch {
    return reply(503, { ok: false, error: "move_unavailable" });
  }
}
