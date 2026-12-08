import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { loadBatchScheduler } from "@/lib/integrations/batch/batchConnection";
import { isBatchProvider, publicBatchError } from "@/lib/integrations/batch/batchProviders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Latest runs of one job (`?job=<id>`, at most 25). Read-only; never returns logs or parameters. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ provider: string }> }): Promise<Response> {
  const { provider } = await ctx.params;
  if (!isBatchProvider(provider)) return NextResponse.json({ ok: false, error: "unknown_provider" }, { status: 404 });
  const jobId = request.nextUrl.searchParams.get("job") ?? "";
  if (!jobId || jobId.length > 300 || /[\x00-\x1f\x7f]/.test(jobId)) return NextResponse.json({ ok: false, error: "batch_job_invalid" }, { status: 400 });
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "workspace:read", requireWorkspaceMembership: true, route: `GET /api/desktop/batch/${provider}/runs`, allowApiKey: false });
  if (session?.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  try {
    const { scheduler } = await loadBatchScheduler(String(session.organizationId), provider);
    const runs = await scheduler.listRuns(jobId);
    return NextResponse.json({ ok: true, data: { provider, jobId, runs, observedAt: new Date().toISOString() } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const notConnected = error instanceof Error && error.message === `${provider}_not_connected`;
    return NextResponse.json({ ok: false, error: notConnected ? "batch_not_connected" : publicBatchError(provider, error) }, { status: notConnected ? 409 : 502 });
  }
}
