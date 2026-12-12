import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { founderContext } from "@/lib/founder/founderAccess";
import { saveFounderDoc } from "@/lib/founder/founderDocs";
import { ACCOUNT_NOTES_DOC, applyNotesChange, NOTE_MAX, readAccountNotes, type NotesChange, type NotesRefusal } from "@/lib/founder/accountNotes";
import { isWorkspaceId } from "@/lib/founder/workspaceLookup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const base = { organizationId: z.string().refine(isWorkspaceId), expectedVersion: z.number().int().min(0) };
const putSchema = z.discriminatedUnion("op", [
  z.object({ ...base, op: z.literal("add_note"), text: z.string().max(NOTE_MAX * 2) }).strict(),
  z.object({ ...base, op: z.literal("delete_note"), noteId: z.string().max(40) }).strict(),
  z.object({ ...base, op: z.literal("set_tags"), tags: z.array(z.string().max(60)).max(20) }).strict(),
]);
const SUMMARY: Record<NotesChange["op"], string> = { add_note: "Note added", delete_note: "Note deleted", set_tags: "Tags changed" };

/** PUT: add or delete a note, or set the tags, on one account. Founder only; every save is kept as a revision. Sends nothing. */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const founder = await founderContext();
  if (!founder) return fail("not_found", 404);
  const raw = await request.text();
  if (raw.length > 4_000) return fail("payload_too_large", 413);
  let json: unknown; try { json = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const body = putSchema.safeParse(json);
  if (!body.success) return fail("invalid_payload", 400);
  const { organizationId, expectedVersion } = body.data;
  const change: NotesChange = body.data.op === "add_note" ? { op: "add_note", text: body.data.text, id: `n${randomBytes(8).toString("hex")}` }
    : body.data.op === "delete_note" ? { op: "delete_note", noteId: body.data.noteId } : { op: "set_tags", tags: body.data.tags };
  let refused: NotesRefusal | null = null;
  try {
    const saved = await saveFounderDoc(ACCOUNT_NOTES_DOC, expectedVersion, founder.email, `${SUMMARY[change.op]}: workspace ${organizationId.slice(-6)}`, (current) => {
      const doc = readAccountNotes(current);
      if (!doc) { refused = "notes_unreadable"; return null; }
      const next = applyNotesChange(doc, organizationId, change, founder.email, new Date());
      if (typeof next === "string") { refused = next; return null; }
      return next;
    });
    if (refused) return fail(refused, refused === "notes_unreadable" ? 503 : 400);
    if (saved === null) return fail("notes_changed", 409, { detail: "The notes changed since you opened them. Reload to see the latest." });
    return NextResponse.json({ ok: true, data: { version: saved.version, account: saved.document.accounts[organizationId] ?? { tags: [], notes: [] } } }, { headers: noStore });
  } catch {
    return fail("notes_unavailable", 503);
  }
}
