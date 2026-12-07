/**
 * GET /api/v1/flags — every V19 flag with what each environment serves and any change in flight.
 * Auth: Bearer API key with `flags:read`. To evaluate flags from an app, use OpenFeature with the OFREP
 * endpoints (POST /ofrep/v1/evaluate/flags). To change a flag, POST /api/v1/flags/flips.
 */
import { NextResponse, type NextRequest } from "next/server";
import { readFlags } from "@/lib/flags/v19/flagStore";
import { flagsApiAuth, noStore } from "@/lib/flags/v19/flagsApi";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await flagsApiAuth(req, "flags:read", "GET /api/v1/flags");
  if (auth instanceof NextResponse) return auth;
  const r = await readFlags(auth.organizationId);
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { flags: r.value.map((f) => ({ ...f, recentFlips: undefined })) } }, { headers: noStore });
}
