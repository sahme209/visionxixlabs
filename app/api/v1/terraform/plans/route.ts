/**
 * POST /api/v1/terraform/plans — CI sends what Terraform or OpenTofu plans to do for one commit.
 *
 * Body: {repository: "owner/name", commit: <full SHA>, root: <folder Terraform ran in, default ".">, workspace?,
 * environment?: <V19 environment slug>, tool?: "terraform" | "opentofu", plan: <`terraform show -json plan.out`, up
 * to 8 MB>}. V19 keeps facts only (addresses, actions, changed attribute names, what its rules found), never the
 * plan or a value; values Terraform marks sensitive are never read. Every approval for that commit then shows the
 * plan in What this touches.
 * Authorization: Bearer <V19 key with change:observe>. Answers {ok, id, digest, counts, findings, replaced}.
 */
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { parseTfPlanUpload, TF_PLAN_MAX_BYTES } from "@/lib/tfPlan/tfPlanKernel";
import { saveTfPlan } from "@/lib/tfPlan/tfPlanStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await changeApiAuth(req, "change:observe", "POST /api/v1/terraform/plans");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, TF_PLAN_MAX_BYTES + 64 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = parseTfPlanUpload(body.value);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400, headers: noStore });
  const plan = (body.value as { plan?: unknown }).plan;
  const digest = createHash("sha256").update(typeof plan === "string" ? plan : JSON.stringify(plan)).digest("hex");
  try {
    const saved = await saveTfPlan({ organizationId: auth.organizationId, apiKeyId: auth.apiKeyId }, parsed.value, digest);
    const v = parsed.value;
    return NextResponse.json({ ok: true, id: saved.id, digest, counts: v.counts, findings: [...new Set(v.signals.map((s) => s.rule))], replaced: saved.replaced }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "plan_not_saved" }, { status: 503, headers: noStore });
  }
}
