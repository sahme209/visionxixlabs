/**
 * GET /api/control/pulls/{owner}/{repo}/{number} — one GitHub pull request as V19 shows it: diff,
 * commits, checks, reviews, V19's rules and the approvals given in V19. Reading it also re-checks
 * the pull request and updates its v19/merge-check status when the verdict changed.
 */
import { readGithubPullForV19 } from "@/lib/connectors/github/githubPullActions";
import { listPreviewVisitsForPull } from "@/lib/preview/previewStore";
import { ERROR_STATUS, member, reply, target } from "../../../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  const ctx = await member();
  if (!ctx) return reply(401, { ok: false, error: "auth_required" });
  const t = target(await params);
  if (!t) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await readGithubPullForV19({ organizationId: ctx.organizationId, owner: t.owner, name: t.name, number: t.number, actorUserId: ctx.userId });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    const previewVisits = await listPreviewVisitsForPull(ctx.organizationId, result.data.repository, result.data.number, result.data.headSha, ctx.userId).catch(() => []);
    return reply(200, { ok: true, data: { ...result.data, canMerge: ctx.canApply, previewVisits } });
  } catch {
    return reply(503, { ok: false, error: "pull_requests_unavailable" });
  }
}
