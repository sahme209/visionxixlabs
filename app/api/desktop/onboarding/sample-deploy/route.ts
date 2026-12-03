/** Paired desktop session: record once that this person finished the sample first deploy. */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import type { AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { recordSampleDeploy } from "@/lib/onboarding/sampleDeployRecord";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  // Read scope: it records only the person's own walkthrough as an audit note, never a deployment.
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/onboarding/sample-deploy", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { headHash?: unknown } | null;
  const r = await recordSampleDeploy(prisma as unknown as AuditEventRepo, { organizationId: String(session.organizationId), userId: String(session.userId), headHash: body?.headHash, via: "desktop" });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, data: { recorded: r.recorded } });
}
