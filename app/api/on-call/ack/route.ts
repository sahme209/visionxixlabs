/**
 * POST /api/on-call/ack — acknowledge a page from the signed link in a V19 On-call email.
 * The link itself is the proof (it names one page and one person and expires after a day);
 * opening the link only shows a confirm button, so mail scanners that follow links acknowledge nothing.
 */
import { NextResponse, type NextRequest } from "next/server";
import { acknowledgeFromLink } from "@/lib/onCall/onCallServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const token = form?.get("t");
  const outcome = await acknowledgeFromLink(typeof token === "string" ? token : null);
  const url = new URL("/on-call/ack", req.nextUrl.origin);
  url.searchParams.set("result", outcome);
  return NextResponse.redirect(url, 303);
}
