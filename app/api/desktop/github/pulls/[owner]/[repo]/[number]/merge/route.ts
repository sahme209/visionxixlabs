/** POST /api/desktop/github/pulls/{owner}/{repo}/{number}/merge { style, headSha } — merge from V19 once its merge check passes. */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { GITHUB_MERGE_STYLES, mergeGithubPullFromV19, type GithubMergeStyle } from "@/lib/connectors/github/githubPullActions";
import { ERROR_STATUS, target } from "@/app/api/control/pulls/shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ owner: string; repo: string; number: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/github/pulls/:owner/:repo/:number/merge", allowApiKey: false, requireWorkspaceMembership: true, requiredCapability: "github:write" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const t = target(await params);
  const body = await request.json().catch(() => null) as { style?: unknown; headSha?: unknown } | null;
  const style = (body?.style ?? "squash") as GithubMergeStyle;
  const headSha = typeof body?.headSha === "string" ? body.headSha : "";
  if (!t || !GITHUB_MERGE_STYLES.includes(style) || !/^[a-f0-9]{40}$/.test(headSha)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  try {
    const result = await mergeGithubPullFromV19({ organizationId: String(session.organizationId), userId: String(session.userId), owner: t.owner, name: t.name, number: t.number, style, headSha });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error, ...(result.reasons ? { reasons: result.reasons } : {}), ...(result.detail ? { detail: result.detail } : {}) }, { status: ERROR_STATUS[result.error] ?? 502 });
    return NextResponse.json({ ok: true, data: { mergeCommitSha: result.mergeCommitSha, environments: result.environments } });
  } catch {
    return NextResponse.json({ ok: false, error: "pull_requests_unavailable" }, { status: 503 });
  }
}
