/** POST /api/desktop/github/pulls/{owner}/{repo}/{number}/approval — ask for approval to merge this exact head commit. */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { requestGithubMergeApproval } from "@/lib/connectors/github/githubPullActions";
import { ERROR_STATUS, target } from "@/app/api/control/pulls/shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ owner: string; repo: string; number: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/github/pulls/:owner/:repo/:number/approval", allowApiKey: false, requireWorkspaceMembership: true, requiredCapability: "github:read" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const t = target(await params);
  if (!t) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  try {
    const result = await requestGithubMergeApproval({ organizationId: String(session.organizationId), userId: String(session.userId), owner: t.owner, name: t.name, number: t.number });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: ERROR_STATUS[result.error] ?? 502 });
    return NextResponse.json({ ok: true, data: { requests: result.requests } });
  } catch {
    return NextResponse.json({ ok: false, error: "pull_requests_unavailable" }, { status: 503 });
  }
}
