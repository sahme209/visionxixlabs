/**
 * GET /api/desktop/agent/receipts/[ref] — what one Agent request cost, in cents.
 *
 * `ref` is the request id the messages route returned (agent_msg_<uuid>). The answer sums the
 * workspace's credit holds for that request's model calls: settled charges, and holds still
 * waiting for the provider's receipt as a ceiling. See lib/billing/requestReceipt.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { AGENT_REQUEST_REF, receiptText, requestReceipt } from "@/lib/billing/requestReceipt";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ ref: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/agent/receipts/[ref]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { ref } = await context.params;
  if (!AGENT_REQUEST_REF.test(ref)) return NextResponse.json({ ok: false, error: "receipt_not_found" }, { status: 404 });
  try {
    const holds = await prisma.aIUsageReservation.findMany({
      where: { organizationId: String(session.organizationId), OR: [{ correlationId: ref }, { correlationId: { startsWith: `${ref}:` } }] },
      select: { status: true, reservedCents: true, settledCents: true },
      take: 200,
    });
    const receipt = requestReceipt(holds);
    return NextResponse.json({ ok: true, data: { ...receipt, text: receiptText(receipt) } }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "receipt_unavailable" }, { status: 503 });
  }
}
