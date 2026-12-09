import { NextResponse } from "next/server";
import { founderContext } from "@/lib/founder/founderAccess";
import { trainingJsonl } from "@/lib/founder/draftQuality";
import { readTrainingPairs } from "@/lib/founder/founderDraftQuality";
import { logAudit } from "@/lib/security/auditLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * GET: every reviewed V19 AI hand-off reply as a redacted JSONL training file (prompt → the reply the
 * founder sent, with the original draft for preference training). Founder only; anyone else gets 404.
 */
export async function GET(): Promise<NextResponse> {
  const ctx = await founderContext();
  if (!ctx) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
  const now = new Date();
  const pairs = await readTrainingPairs(now);
  if (!pairs) return NextResponse.json({ ok: false, error: "pairs_unavailable" }, { status: 503, headers: noStore });
  await logAudit({ action: "support_training_pairs_exported", actor: "admin", metadata: { by: ctx.email, pairs: pairs.length } });
  return new NextResponse(trainingJsonl(pairs), {
    headers: { ...noStore, "Content-Type": "application/x-ndjson; charset=utf-8", "Content-Disposition": `attachment; filename="v19-ai-support-pairs-${now.toISOString().slice(0, 10)}.jsonl"` },
  });
}
