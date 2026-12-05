/**
 * GET /api/v1/hosting/deployments/{id}?after=<log line id> — one folder deployment (from `vxl host deploy`):
 * { deployment: { id, status, reason, url, sha256, label, ... }, logs: [{ id, stream, text, at }] }.
 * status: pending | building | pulling | starting | healthy | failed | removed. Pass the last log id as `after`
 * to get only new lines. Auth: `deploy:request`.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { uploadDeploymentStatus } from "@/lib/hosting/hostingUploadsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "GET /api/v1/hosting/deployments/{id}");
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const afterRaw = req.nextUrl.searchParams.get("after") ?? "0";
  if (!/^\d{1,19}$/.test(afterRaw)) return NextResponse.json({ ok: false, error: "invalid_query", detail: "after is a log line id" }, { status: 422, headers: noStore });
  try {
    const data = await uploadDeploymentStatus(auth.organizationId, id, BigInt(afterRaw));
    if (!data) return NextResponse.json({ ok: false, error: "deployment_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
