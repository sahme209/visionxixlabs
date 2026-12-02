import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { kubernetesDeleteRunbookWorkflow } from "@/lib/releaseops/kubernetesDeleteRunbookTemplate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * GET /api/control/templates/kubernetes-delete?namespace=&kind=&name=[&timeoutMinutes=]
 * Downloads a runbook workflow that deletes one named Kubernetes resource. Members only. Generating text
 * changes nothing; the workflow runs only as an approved runbook run that V19 dispatches.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const q = request.nextUrl.searchParams;
  const t = q.get("timeoutMinutes");
  const r = kubernetesDeleteRunbookWorkflow({ namespace: q.get("namespace") ?? "", kind: q.get("kind") ?? "", name: q.get("name") ?? "", timeoutMinutes: t ? Number(t) : undefined });
  if (!r.ok) return NextResponse.json({ ok: false, error: "template_input_invalid", detail: r.error }, { status: 400, headers: noStore });
  return new NextResponse(r.yaml, { status: 200, headers: { ...noStore, "Content-Type": "text/yaml; charset=utf-8", "Content-Disposition": `attachment; filename="${r.filename}"` } });
}
