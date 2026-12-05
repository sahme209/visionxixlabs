/**
 * POST /api/control/pulls/{owner}/{repo}/{number}/merge { style, headSha } — merge from V19.
 * Needs a role that may apply changes. V19's merge check runs again and must pass on this exact
 * head commit; GitHub still applies the branch's own protection. Audited as github.pull_merged.
 */
import type { NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { GITHUB_MERGE_STYLES, mergeGithubPullFromV19, type GithubMergeStyle } from "@/lib/connectors/github/githubPullActions";
import { ERROR_STATUS, member, reply, target } from "../../../../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest, { params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const ctx = await member();
  if (!ctx) return reply(401, { ok: false, error: "auth_required" });
  if (!ctx.canApply) return reply(403, { ok: false, error: "forbidden_role" });
  const t = target(await params);
  const body = await req.json().catch(() => null) as { style?: unknown; headSha?: unknown } | null;
  const style = (body?.style ?? "squash") as GithubMergeStyle;
  const headSha = typeof body?.headSha === "string" ? body.headSha : "";
  if (!t || !GITHUB_MERGE_STYLES.includes(style) || !/^[a-f0-9]{40}$/.test(headSha)) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await mergeGithubPullFromV19({ organizationId: ctx.organizationId, userId: ctx.userId, owner: t.owner, name: t.name, number: t.number, style, headSha });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.reasons ? { reasons: result.reasons } : {}), ...(result.detail ? { detail: result.detail } : {}) });
    return reply(200, { ok: true, data: { mergeCommitSha: result.mergeCommitSha, environments: result.environments } });
  } catch {
    return reply(503, { ok: false, error: "pull_requests_unavailable" });
  }
}
