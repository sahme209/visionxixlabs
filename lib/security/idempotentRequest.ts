/**
 * Optional Idempotency-Key for an API route, in one call.
 *
 * Without the header the request just runs. With it:
 * - same key and body as an earlier finished request: its answer is returned again
 *   (header X-VXL-Idempotent-Replay: true) and nothing runs twice;
 * - same key, other body: 422; same key still running: 409; malformed key: 400;
 * - 2xx and 4xx answers are kept for 24 h; a 5xx or a throw gives the key back,
 *   so a retry after a server error runs again.
 *
 * `body` is the parsed request; it is hashed as JSON to spot a key reused with
 * another request.
 *
 * `keepSuccessOnly`: also give the key back after a 4xx, for routes whose refusals
 * change nothing and may pass later (a change window opening, a write that lost a race).
 */

import { NextResponse, type NextRequest } from "next/server";
import { hashRequestBody, parseIdempotencyKeyHeader } from "./idempotency";
import { claimIdempotencySlot, completeIdempotencySlot, releaseIdempotencySlot } from "./idempotencyStore";

export type RouteAnswer = { status: number; body: Record<string, unknown> };

export async function idempotentRequest(
  req: NextRequest,
  input: { organizationId: string; routePath: string; body: unknown; headers?: Record<string, string>; keepSuccessOnly?: boolean },
  run: () => Promise<RouteAnswer>,
): Promise<NextResponse> {
  const headers = input.headers ?? {};
  const header = req.headers.get("idempotency-key");
  if (header === null) {
    const answer = await run();
    return NextResponse.json(answer.body, { status: answer.status, headers });
  }
  const key = parseIdempotencyKeyHeader(header);
  if (!key.ok) {
    return NextResponse.json({ ok: false, error: "idempotency_key_invalid", message: `Idempotency-Key header invalid: ${key.reason}.` }, { status: 400, headers });
  }
  const claim = await claimIdempotencySlot({
    organizationId: input.organizationId,
    idempotencyKey: key.key,
    routePath: input.routePath,
    requestBodyHash: hashRequestBody(JSON.stringify(input.body ?? null)),
  });
  if (claim.decision.kind === "replay_completed" && claim.decision.cachedResponse) {
    const cached = claim.decision.cachedResponse;
    return NextResponse.json(cached.body as Record<string, unknown>, { status: cached.httpStatus, headers: { ...headers, "X-VXL-Idempotent-Replay": "true" } });
  }
  if (claim.decision.kind === "in_flight" || claim.decision.kind === "body_mismatch") {
    return NextResponse.json({ ok: false, error: claim.decision.kind, message: claim.decision.message }, { status: claim.decision.httpStatus ?? 409, headers });
  }
  const slot = claim.recordId;
  let answer: RouteAnswer;
  try {
    answer = await run();
  } catch (err) {
    if (slot) await releaseIdempotencySlot(slot);
    throw err;
  }
  if (slot) {
    if (answer.status >= 500 || (input.keepSuccessOnly && answer.status >= 400)) await releaseIdempotencySlot(slot);
    else {
      await completeIdempotencySlot({
        recordId: slot,
        status: answer.status < 400 ? "completed" : "failed",
        responseStatus: answer.status,
        responseBody: answer.body,
        organizationId: input.organizationId,
        correlationId: `v1_idem_${Date.now().toString(36)}`,
      });
    }
  }
  return NextResponse.json(answer.body, { status: answer.status, headers });
}
