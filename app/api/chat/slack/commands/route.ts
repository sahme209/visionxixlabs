import type { NextRequest } from "next/server";
import { chatApprovalDeps } from "@/lib/chat/chatApprovalDeps";
import { handleSlackCommand, readSignedSlackBody } from "@/lib/chat/slackHttp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Slack slash command `/v19` (link, unlink, help). */
export async function POST(request: NextRequest) {
  const signed = await readSignedSlackBody(request);
  if (!signed.ok) return signed.response;
  return handleSlackCommand(signed.body, chatApprovalDeps);
}
