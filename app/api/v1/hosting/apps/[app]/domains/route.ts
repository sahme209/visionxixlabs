/**
 * GET /api/v1/hosting/apps/{app}/domains — where each environment's custom domains stand (`vxl host domains`): the
 * step (add_record, fix_record, remove_ipv6, waiting_https, https_failed, ready, ...), a plain headline, the exact
 * DNS records to add, change or remove with what the domain answers today, the www/bare partner worth adding, and
 * HTTPS as the server last reported it. Also each environment's default address. {app} is the slug or id.
 *
 * Auth: Bearer API key with `hosting:read`. Read-only: DNS is looked up when asked; nothing is added or changed.
 * Adding or removing a domain stays in the cockpit (it changes production routing).
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { hostingAppDomains } from "@/lib/hosting/hostingApiStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps/{app}/domains");
  if (auth instanceof NextResponse) return auth;
  const { app } = await params;
  try {
    const result = await hostingAppDomains(auth.organizationId, app);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { app: result.app, environments: result.environments, count: result.count, sentence: result.sentence } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
