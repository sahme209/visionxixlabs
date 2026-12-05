/**
 * POST /api/hosting/hooks/<token>   V19 Hosting deploy hook. The secret URL deploys its environment's branch through
 * every environment rule (approvals, freezes, checks), as the member who created it. Repeated calls within a minute
 * start one deploy. Answers 202 with whether the deploy started, never the hook's settings.
 */
import { NextResponse } from "next/server";
import { deployHookTokenShapeOk } from "@/lib/hosting/hostingOps";
import { runDeployHook } from "@/lib/hosting/hostingOpsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "no-store" };

export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!deployHookTokenShapeOk(token)) return NextResponse.json({ ok: false, error: "hook_not_found" }, { status: 404, headers: noStore });
  try {
    const outcome = await runDeployHook(token);
    if (!outcome) return NextResponse.json({ ok: false, error: "hook_not_found" }, { status: 404, headers: noStore });
    if (!outcome.ok) return NextResponse.json({ ok: false, error: outcome.approvalRequired ? "approval_required" : (outcome.error ?? "deploy_refused") }, { status: outcome.status >= 500 ? 503 : 409, headers: noStore });
    return NextResponse.json({ ok: true, data: { started: true, executionId: outcome.executionId } }, { status: 202, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
