import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { verifyWorker } from "@/lib/founder/marketing/workerAuth.server";
import { acceptAiAnswer, readAiJobs, readTemplateFor } from "@/lib/founder/marketing/marketingRun.server";
import { parseAiAnswer } from "@/lib/founder/marketing/compose";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

/** GET: writing jobs waiting for V19 AI. Only V19's own GitHub worker may ask (GitHub OIDC). Returns prompts, never keys. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!(await verifyWorker(request.headers.get("authorization")))) return fail("unauthorized", 401);
  try { return NextResponse.json({ ok: true, data: { jobs: await readAiJobs() } }, { headers: noStore }); }
  catch { return fail("jobs_unavailable", 503); }
}

const postSchema = z.object({ results: z.array(z.object({ id: z.string().regex(/^mp_[a-f0-9-]{6,40}$/), answer: z.string().max(60_000).nullable() }).strict()).max(20) }).strict();

/** POST: V19 AI's answers. Each one replaces the template only if it passes every honesty check. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!(await verifyWorker(request.headers.get("authorization")))) return fail("unauthorized", 401);
  const raw = await request.text();
  if (raw.length > 400_000) return fail("payload_too_large", 413);
  let json: unknown; try { json = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const body = postSchema.safeParse(json);
  if (!body.success) return fail("invalid_payload", 400);
  let used = 0;
  try {
    for (const r of body.data.results) {
      const tpl = await readTemplateFor(r.id);
      if (!tpl) continue;
      if (await acceptAiAnswer(r.id, r.answer ? parseAiAnswer(tpl.channel, tpl, r.answer) : null, "worker")) used++;
    }
  } catch { return fail("jobs_unavailable", 503); }
  return NextResponse.json({ ok: true, data: { received: body.data.results.length, used } }, { headers: noStore });
}
