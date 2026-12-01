import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { founderContext } from "@/lib/founder/founderAccess";
import { saveFounderDoc } from "@/lib/founder/founderDocs";
import { readFollowUpState, setAnswered } from "@/lib/founder/leadFollowUps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const DOC_ID = "lead-followups";
const putSchema = z.object({ leadId: z.string().min(1).max(64), answered: z.boolean(), expectedVersion: z.number().int().min(0) }).strict();

/** PUT: mark one contact request answered or waiting again. Founder only; keeps every version. */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const founder = await founderContext();
  if (!founder) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > 2_000) return fail("payload_too_large", 413);
  let json: unknown; try { json = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const body = putSchema.safeParse(json);
  if (!body.success) return fail("invalid_payload", 400);
  try {
    const saved = await saveFounderDoc(DOC_ID, body.data.expectedVersion, founder.email, `${body.data.answered ? "Answered" : "Waiting again"}: lead ${body.data.leadId.slice(-6)}`,
      (current) => setAnswered(readFollowUpState(current), body.data.leadId, body.data.answered, founder.email, new Date()));
    if (saved === null) return fail("followups_changed", 409, { detail: "The list changed since you opened it. Reload to see the latest." });
    return NextResponse.json({ ok: true, data: { version: saved.version, state: saved.document } }, { headers: noStore });
  } catch {
    return fail("followups_unavailable", 503);
  }
}
