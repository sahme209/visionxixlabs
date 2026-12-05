import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { founderContext } from "@/lib/founder/founderAccess";
import { saveFounderDoc } from "@/lib/founder/founderDocs";
import { OUTREACH_LOG_DOC, readOutreachLog, setContacted } from "@/lib/founder/outreachLog";
import { isWorkspaceId } from "@/lib/founder/workspaceLookup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const putSchema = z.object({
  organizationId: z.string().refine(isWorkspaceId),
  action: z.string().regex(/^[a-z][a-z-]{0,39}$/),
  contacted: z.boolean(),
  expectedVersion: z.number().int().min(0),
}).strict();

/** PUT: mark one workspace contacted for its current action, or undo it. Founder only; keeps every version. Sends nothing. */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const founder = await founderContext();
  if (!founder) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > 2_000) return fail("payload_too_large", 413);
  let json: unknown; try { json = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const body = putSchema.safeParse(json);
  if (!body.success) return fail("invalid_payload", 400);
  const { organizationId, action, contacted, expectedVersion } = body.data;
  try {
    const saved = await saveFounderDoc(OUTREACH_LOG_DOC, expectedVersion, founder.email, `${contacted ? "Contacted" : "Not contacted"}: workspace ${organizationId.slice(-6)} (${action})`,
      (current) => setContacted(readOutreachLog(current), organizationId, action, contacted, founder.email, new Date()));
    if (saved === null) return fail("outreach_changed", 409, { detail: "The list changed since you opened it. Reload to see the latest." });
    return NextResponse.json({ ok: true, data: { version: saved.version, log: saved.document } }, { headers: noStore });
  } catch {
    return fail("outreach_unavailable", 503);
  }
}
