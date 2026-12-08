/**
 * POST /api/control/hosting/apps/<appId>/deploy   { environmentId, ref, refKind?: "branch"|"tag", promotedFromExecutionId?, changeTicket?, stabilityReason?, guardFixReason? }
 * Header: Idempotency-Key. Deploys (or promotes) the app into one environment as the signed-in person, through
 * the same governed deploy as the desktop app: approvals, freezes, change tickets, branch policies and audit all
 * apply. The emergency bypass is not available here.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { governedAppDeploy } from "@/lib/hosting/appDeploy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  const { appId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const str = (k: string) => (typeof body?.[k] === "string" ? (body[k] as string) : undefined);
  return governedAppDeploy({
    organizationId: String(c.organizationId), userId: String(c.userId), appId, url: request.url, signal: request.signal,
    idempotencyKey: request.headers.get("idempotency-key") ?? "",
    input: { environmentId: str("environmentId") ?? "", ref: str("ref")?.trim() || "main", refKind: body?.refKind === "tag" ? "tag" : "branch", promotedFromExecutionId: str("promotedFromExecutionId"), changeTicket: str("changeTicket"), stabilityReason: str("stabilityReason"), guardFixReason: str("guardFixReason") },
  });
}
