/**
 * POST /api/webhooks/github-marketplace — GitHub Marketplace listing webhook.
 *
 * V19 Change Safety is listed with one free plan, so a Marketplace purchase,
 * plan change or cancellation needs no billing or provisioning work: the
 * workspace connection is made by the App installation itself
 * (/api/integrations/github/install-callback). This route only acknowledges
 * GitHub's deliveries so the listing's webhook stays healthy.
 *
 * When GITHUB_MARKETPLACE_WEBHOOK_SECRET is set, deliveries must carry a valid
 * X-Hub-Signature-256. Nothing is written either way, so an unsigned delivery
 * can't change any state.
 */

import { NextResponse, type NextRequest } from "next/server";
import { verifyGitHubSignature } from "@/lib/releaseops/githubWebhookResponder";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(req: NextRequest): Promise<Response> {
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ ok: false, error: "body_too_large" }, { status: 413 });

  const secret = process.env.GITHUB_MARKETPLACE_WEBHOOK_SECRET;
  if (secret) {
    const sig = verifyGitHubSignature(raw, req.headers.get("x-hub-signature-256"), secret);
    if (!sig.ok) return NextResponse.json({ ok: false, error: "invalid_signature" }, { status: 401 });
  }

  const event = req.headers.get("x-github-event") ?? "";
  if (event !== "marketplace_purchase" && event !== "ping") {
    return NextResponse.json({ ok: true, outcome: "ignored" }, { status: 200 });
  }
  return NextResponse.json({ ok: true, outcome: "acknowledged" }, { status: 200 });
}
