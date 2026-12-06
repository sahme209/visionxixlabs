import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readBatchEvidence } from "@/lib/integrations/batch/batchEvidence";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The latest 50 batch scheduler actions (and Airflow DAG triggers) with who, why and outcome. */
export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "workspace:read", requireWorkspaceMembership: true, route: "GET /api/desktop/batch/evidence", allowApiKey: false });
  if (session?.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, data: { entries: await readBatchEvidence(prisma, String(session.organizationId)) } }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "batch_evidence_unavailable" }, { status: 503 });
  }
}
