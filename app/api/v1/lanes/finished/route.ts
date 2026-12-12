/**
 * A pipeline says it is done: POST /api/v1/lanes/finished { environment, runKey, result? }.
 * Its hold on the environment ends (or it leaves the line) and the next deploy gets its turn. Only runs
 * the key's owner put in line. `result` (succeeded | failed | cancelled) shows in the timeline. Saying it
 * twice is fine: the second answer has `ended: 0`. Call it whether the deploy passed or failed; without
 * it the hold lasts until the environment's hold limit, which raises a conflict alert.
 *
 * Auth: Bearer API key with `deploy:lanes` (or `deploy:*`).
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { parsePipelineLaneRequest } from "@/lib/deployLanes/laneKernel";
import { finishPipelineRun } from "@/lib/deployLanes/laneStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:lanes", "POST /api/v1/lanes/finished");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, 4 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = parsePipelineLaneRequest(body.value, { finished: true });
  if (!parsed.ok) return NextResponse.json({ ok: false, error: "invalid_payload", detail: parsed.detail }, { status: 422, headers: noStore });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const r = await finishPipelineRun({ organizationId: auth.organizationId, environmentSlug: parsed.value.environment, userId: actor.actor.userId, runKey: parsed.value.runKey, result: parsed.value.result });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { ended: r.ended } }, { headers: noStore });
}
