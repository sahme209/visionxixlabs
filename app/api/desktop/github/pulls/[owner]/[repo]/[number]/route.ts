/** GET /api/desktop/github/pulls/{owner}/{repo}/{number} — one pull request as V19 shows it (diff, checks, reviews, rules). */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readGithubPullForV19 } from "@/lib/connectors/github/githubPullActions";
import { ERROR_STATUS, target } from "@/app/api/control/pulls/shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest, { params }: { params: Promise<{ owner: string; repo: string; number: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/github/pulls/:owner/:repo/:number", allowApiKey: false, requireWorkspaceMembership: true, requiredCapability: "github:read" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const t = target(await params);
  if (!t) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  try {
    const result = await readGithubPullForV19({ organizationId: String(session.organizationId), owner: t.owner, name: t.name, number: t.number, actorUserId: String(session.userId) });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: ERROR_STATUS[result.error] ?? 502 });
    return NextResponse.json({ ok: true, data: result.data });
  } catch {
    return NextResponse.json({ ok: false, error: "pull_requests_unavailable" }, { status: 503 });
  }
}
