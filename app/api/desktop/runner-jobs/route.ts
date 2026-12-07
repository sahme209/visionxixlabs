/**
 * GET /api/desktop/runner-jobs?repository=owner/name&commit=sha
 *
 * The V19 Runner test job for one commit, for the desktop pull request page: status, steps, the end of the log
 * and GitHub's time for the same commit. `data` is null when V19 Runner hasn't tested that commit.
 * Same reader as the cockpit's Runners page (lib/ci/ciJobHttp.ts).
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readCommitTestJob } from "@/lib/ci/ciJobHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const principal = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "github:read", allowApiKey: false, route: "GET /api/desktop/runner-jobs" });
  if (!principal) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const params = request.nextUrl.searchParams;
  const out = await readCommitTestJob(String(principal.organizationId), params.get("repository"), params.get("commit"));
  return NextResponse.json(out.body, { status: out.status, headers: noStore });
}
