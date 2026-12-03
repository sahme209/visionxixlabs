import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { cloudFormationDeleteRunbookWorkflow } from "@/lib/releaseops/cloudFormationDeleteRunbookTemplate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * GET /api/control/templates/cloudformation-delete?stack=&region=[&timeoutMinutes=]
 * Downloads a runbook workflow that deletes one named CloudFormation stack. Members only. Generating text
 * changes nothing; the workflow runs only as an approved runbook run that V19 dispatches.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const q = request.nextUrl.searchParams;
  const t = q.get("timeoutMinutes");
  const r = cloudFormationDeleteRunbookWorkflow({ stack: q.get("stack") ?? "", region: q.get("region") ?? "", timeoutMinutes: t ? Number(t) : undefined });
  if (!r.ok) return NextResponse.json({ ok: false, error: "template_input_invalid", detail: r.error }, { status: 400, headers: noStore });
  return new NextResponse(r.yaml, { status: 200, headers: { ...noStore, "Content-Type": "text/yaml; charset=utf-8", "Content-Disposition": `attachment; filename="${r.filename}"` } });
}
