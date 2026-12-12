import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { loadBatchScheduler } from "@/lib/integrations/batch/batchConnection";
import { isBatchProvider, publicBatchError } from "@/lib/integrations/batch/batchProviders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Lists the scheduler's jobs (first page, at most 50). Read-only. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ provider: string }> }): Promise<Response> {
  const { provider } = await ctx.params;
  if (!isBatchProvider(provider)) return NextResponse.json({ ok: false, error: "unknown_provider" }, { status: 404 });
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "workspace:read", requireWorkspaceMembership: true, route: `GET /api/desktop/batch/${provider}/jobs`, allowApiKey: false });
  if (session?.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  try {
    const { scheduler, metadata } = await loadBatchScheduler(String(session.organizationId), provider);
    const jobs = await scheduler.listJobs();
    return NextResponse.json({ ok: true, data: { provider, jobs, actionsEnabled: metadata.actionsEnabled === true, pageOnFailure: metadata.pageOnFailure === true, observedAt: new Date().toISOString() } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const notConnected = error instanceof Error && error.message === `${provider}_not_connected`;
    return NextResponse.json({ ok: false, error: notConnected ? "batch_not_connected" : publicBatchError(provider, error) }, { status: notConnected ? 409 : 502 });
  }
}
