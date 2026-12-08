/** GET /api/desktop/github/pulls — open pull requests on the workspace's GitHub repositories, with V19's merge check. */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { listGithubPullsForV19 } from "@/lib/connectors/github/githubPullActions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/github/pulls", allowApiKey: false, requireWorkspaceMembership: true, requiredCapability: "github:read" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, data: await listGithubPullsForV19(String(session.organizationId), { viewerId: session.userId }) });
  } catch {
    return NextResponse.json({ ok: false, error: "pull_requests_unavailable" }, { status: 503 });
  }
}
