/**
 * POST /api/change-record/unsubscribe?t=…[&resume=1] — stops (or restarts) the Monday change record for
 * the one user the signed token names. RFC 8058 one-click target of the List-Unsubscribe header, and the
 * form on /change-record/stop. The token is the only authority; it can do nothing else.
 */
import { NextResponse, type NextRequest } from "next/server";
import { logAudit } from "@/lib/security/auditLog";
import { supportTokenSecret, verifyRecordUnsubscribeToken } from "@/lib/supportAgent/tokens";
import { RECORD_RESUBSCRIBED_ACTION, RECORD_UNSUBSCRIBED_ACTION } from "@/lib/changes/weeklyChangeRecord";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = supportTokenSecret();
  if (!secret) return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: noStore });
  const userId = verifyRecordUnsubscribeToken(secret, req.nextUrl.searchParams.get("t"));
  if (!userId) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: noStore });
  const resume = req.nextUrl.searchParams.get("resume") === "1";
  await logAudit({ action: resume ? RECORD_RESUBSCRIBED_ACTION : RECORD_UNSUBSCRIBED_ACTION, actor: "user", metadata: { userId } });
  return NextResponse.json({ ok: true, subscribed: resume }, { headers: noStore });
}
