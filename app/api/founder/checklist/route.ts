import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { founderContext } from "@/lib/founder/founderAccess";
import { OWNER_CHECKLIST, readChecklistState, setDone } from "@/lib/founder/ownerChecklist";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
/** Stored beside the operations map in the founder document table, with the same version history. */
const CHECKLIST_ID = "owner-checklist";

/** GET: which owner to-do items are done. Founder only. */
export async function GET(): Promise<NextResponse> {
  if (!await founderContext()) return fail("not_found", 404);
  try {
    const row = await prisma.founderBlueprint.findUnique({ where: { id: CHECKLIST_ID }, select: { document: true, version: true } });
    return NextResponse.json({ ok: true, data: { state: readChecklistState(row?.document), version: row?.version ?? 0 } }, { headers: noStore });
  } catch {
    return fail("checklist_unavailable", 503);
  }
}

const putSchema = z.object({ key: z.string().min(1).max(80), done: z.boolean(), note: z.string().trim().max(500).optional(), expectedVersion: z.number().int().min(0) }).strict();

/** PUT: mark one item done or not done, if nobody changed the list since the version read. Keeps every version. */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const founder = await founderContext();
  if (!founder) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > 10_000) return fail("payload_too_large", 413);
  let json: unknown; try { json = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const body = putSchema.safeParse(json);
  if (!body.success) return fail("invalid_payload", 400);
  const item = OWNER_CHECKLIST.find((i) => i.key === body.data.key);
  if (!item) return fail("unknown_item", 422);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.founderBlueprint.findUnique({ where: { id: CHECKLIST_ID }, select: { version: true, document: true } });
      if ((current?.version ?? 0) !== body.data.expectedVersion) return null;
      const next = setDone(readChecklistState(current?.document), item.key, body.data.done, founder.email, new Date(), body.data.note || undefined);
      if (!next) return null;
      const version = body.data.expectedVersion + 1;
      if (current) {
        const r = await tx.founderBlueprint.updateMany({ where: { id: CHECKLIST_ID, version: body.data.expectedVersion }, data: { document: next as object, version, updatedByEmail: founder.email } });
        if (r.count !== 1) return null;
      } else {
        await tx.founderBlueprint.create({ data: { id: CHECKLIST_ID, document: next as object, version, updatedByEmail: founder.email } });
      }
      await tx.founderBlueprintRevision.create({ data: { blueprintId: CHECKLIST_ID, version, document: next as object, summary: `${body.data.done ? "Done" : "Reopened"}: ${item.title}`, savedByEmail: founder.email } });
      return { version, state: next };
    });
    if (result === null) return fail("checklist_changed", 409, { detail: "The list changed since you opened it. Reload to see the latest." });
    return NextResponse.json({ ok: true, data: result }, { headers: noStore });
  } catch {
    return fail("checklist_unavailable", 503);
  }
}
