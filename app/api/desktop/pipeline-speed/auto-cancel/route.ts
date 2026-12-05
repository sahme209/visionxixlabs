/**
 * POST /api/desktop/pipeline-speed/auto-cancel — body { repository, enabled }.
 * A workspace owner or admin on a paired desktop session switches automatic cancel of replaced runs on or off. Audited.
 */
import type { NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { fail, handleAutoCancelSetting } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "deploy:execute", requireWorkspaceAdmin: true, allowApiKey: false, route: "POST /api/desktop/pipeline-speed/auto-cancel" });
  if (!session || session.credentialKind !== "desktop_session") return fail("desktop_session_required", 401);
  return handleAutoCancelSetting({ organizationId: String(session.organizationId), userId: String(session.userId), body: await request.json().catch(() => null) });
}
