import { NextResponse, after, type NextRequest } from "next/server";
import { chatApprovalDeps } from "@/lib/chat/chatApprovalDeps";
import { handleSlackInteraction, postToSlackResponseUrl, readSignedSlackBody } from "@/lib/chat/slackHttp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Slack button presses (Approve / Reject). Slack needs an answer within three seconds, so the
 * signed request is acknowledged at once and the vote is recorded right after; the result
 * is posted back to the message through Slack's response URL.
 */
export async function POST(request: NextRequest) {
  const signed = await readSignedSlackBody(request);
  if (!signed.ok) return signed.response;
  after(() => handleSlackInteraction(signed.body, chatApprovalDeps, postToSlackResponseUrl));
  return new NextResponse(null, { status: 200 });
}
