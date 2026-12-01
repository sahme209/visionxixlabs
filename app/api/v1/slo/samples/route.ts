/**
 * POST /api/v1/slo/samples — report hourly request counts so error budgets can gate production deploys.
 * Body: { environment: "<slug>", samples: [{ service, hourStart (ISO, on the hour), good, total }] } (≤ 720).
 * Re-sending an hour replaces it. The environment opts in with an `slo:<percent>` tag (e.g. slo:99.9),
 * optionally `slo-window:<days>` (default 30) and `slo-gate:off` to report without blocking.
 * When a service burns its budget at least 14.4x too fast within two hours of a successful deployment,
 * V19 records it once and sends `deployment.error_budget_burn` so a pipeline can roll back.
 *
 * Auth: Bearer API key with `slo:report`.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { recordSloSamples } from "@/lib/slo/sloSampleStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const sampleSchema = z.object({
  service: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/),
  hourStart: z.string().datetime({ offset: true }).transform((s) => new Date(s)).refine((d) => d.getTime() % 3_600_000 === 0, { message: "hourStart must be on the hour" }),
  good: z.number().int().min(0).max(1e12),
  total: z.number().int().min(0).max(1e12),
}).strict().refine((s) => s.good <= s.total, { message: "good cannot exceed total", path: ["good"] });

const bodySchema = z.object({
  environment: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  samples: z.array(sampleSchema).min(1).max(720),
}).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "slo:report", "POST /api/v1/slo/samples");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, 512 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const now = new Date();
  if (parsed.data.samples.some((s) => s.hourStart.getTime() > now.getTime())) return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["samples: hourStart cannot be in the future"] }, { status: 422, headers: noStore });
  const result = await recordSloSamples({ organizationId: auth.organizationId, environmentSlug: parsed.data.environment, samples: parsed.data.samples, now });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: result.data }, { headers: noStore });
}
