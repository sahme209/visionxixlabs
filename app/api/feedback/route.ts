/**
 * POST /api/feedback
 *
 * In-product feedback capture. Body shape:
 *   { sentiment: "happy" | "neutral" | "frustrated",
 *     message: string,
 *     pagePath?: string }
 *
 * Anonymous-allowed: works without auth context (we still attribute
 * email + organizationId when the caller is signed in). Limited to
 * 20 messages per source address per hour (FEEDBACK_LIMIT).
 */

import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { captureFeedback, isFeedbackSentiment } from "@/lib/feedback/feedbackStore";
import { apiOk, apiErr, asApiSourceMode, resolveCorrelationId } from "@/lib/api";
import { AxiomErrors } from "@/lib/errors/axiomErrors";
import { NextResponse } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { FEEDBACK_LIMIT, allowAttempt } from "@/lib/security/durableRateLimit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const correlationId = resolveCorrelationId(req.headers);
  // Anonymous callers can post here, so cap it per source address to keep spam out of the feedback table.
  if (!(await allowAttempt(FEEDBACK_LIMIT, clientIp(req) ?? "unknown").catch(() => true))) {
    return NextResponse.json({ ok: false, error: "Too many feedback messages from this network. Try again later." }, { status: 429, headers: { "Retry-After": "600" } });
  }
  try {
    const body = (await req.json()) as { sentiment?: string; message?: string; pagePath?: string } | null;
    if (!body?.message || !body.sentiment || !isFeedbackSentiment(body.sentiment)) {
      throw AxiomErrors.validation("feedback.invalid", "sentiment + message required.");
    }

    const ctx = await currentContext().catch(() => null);
    const userAgent = req.headers.get("user-agent") ?? undefined;
    const result = await captureFeedback({
      sentiment: body.sentiment,
      message: body.message,
      pagePath: body.pagePath,
      email: ctx?.email,
      organizationId: ctx?.organizationId ? String(ctx.organizationId) : undefined,
      userAgent,
    });
    return apiOk(result, {
      correlationId,
      safetyContract: "notification_read_only",
      sourceMode: asApiSourceMode("live"),
    });
  } catch (err) {
    return apiErr(err, { correlationId, safetyContract: "notification_read_only" });
  }
}
