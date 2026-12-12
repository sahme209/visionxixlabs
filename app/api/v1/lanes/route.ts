/**
 * Deploy lanes for any pipeline. Jenkins, CircleCI, Buildkite or any script waits its turn on an
 * environment that runs one deploy at a time, in the same line as V19 deploys, GitHub runs behind the
 * V19 App and gated Azure DevOps, GitLab, Harness and Octopus runs. The key acts as its owner.
 *
 * POST /api/v1/lanes
 *   Body: { environment, runKey, repository, ref?, commit?, rollback? }
 *   `status: "go"`: the lane is this run's (or the lane is off). Deploy, then POST /api/v1/lanes/finished.
 *   `status: "wait"`: the run is in line (`position`, `ahead`, `holder`). Ask again with the same runKey
 *   every 10 to 30 seconds to keep its place; when its turn comes it has 15 minutes to ask again and take it.
 *   Asking again while holding returns go with `alreadyHolding: true`, so a retried step is safe.
 *
 * GET /api/v1/lanes?environment=<slug>
 *   Who holds the environment now and who is waiting, in order.
 *
 * Auth: Bearer API key with `deploy:lanes` (or `deploy:*`). The owner must still be a member who can deploy.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { parsePipelineLaneRequest } from "@/lib/deployLanes/laneKernel";
import { pipelineLaneTurn, readDeployLaneBoard } from "@/lib/deployLanes/laneStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MESSAGES: Record<string, string> = {
  environment_not_found: "No environment with that slug in this workspace.",
  deploy_lanes_unavailable: "V19 could not check who else is deploying to this environment. Try again in a moment; do not deploy until it answers.",
};
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, error, ...(MESSAGES[error] ? { message: MESSAGES[error] } : {}), ...extra }, { status, headers: noStore });

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:lanes", "POST /api/v1/lanes");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, 4 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = parsePipelineLaneRequest(body.value);
  if (!parsed.ok) return fail(422, "invalid_payload", { detail: parsed.detail });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return fail(actor.status, actor.error);
  const r = parsed.value;
  const result = await pipelineLaneTurn({ organizationId: auth.organizationId, environmentSlug: r.environment, userId: actor.actor.userId, runKey: r.runKey, repositoryFullName: r.repository, ref: r.ref, commitSha: r.commit, isRollback: r.rollback });
  if (!result.ok) return fail(result.status, result.error);
  return NextResponse.json({ ok: true, data: result.view }, { status: 200, headers: noStore });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:lanes", "GET /api/v1/lanes");
  if (auth instanceof NextResponse) return auth;
  const slug = req.nextUrl.searchParams.get("environment") ?? "";
  if (!SLUG.test(slug)) return fail(422, "invalid_query", { detail: "environment is an environment slug, such as production." });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return fail(actor.status, actor.error);
  const board = await readDeployLaneBoard(auth.organizationId, actor.actor.userId).catch(() => null);
  if (!board) return fail(503, "deploy_lanes_unavailable");
  const env = board.environments.find((e) => e.slug === slug);
  if (!env) return fail(404, "environment_not_found");
  const entry = (e: NonNullable<typeof env.holder>) => ({ actor: e.actorLabel, repository: e.repositoryFullName, ref: e.ref, source: e.source, runKey: e.source === "pipeline" ? e.runId : null, rollback: e.isRollback, position: e.position, minutes: e.minutes, yours: e.mine });
  return NextResponse.json({
    ok: true,
    data: {
      environment: { slug: env.slug, name: env.name },
      lane: env.mode === "off" ? "off" : "on",
      scope: env.mode === "one_per_repository" ? "repository" : "environment",
      maxHoldMinutes: env.maxHoldMinutes,
      holder: env.holder ? entry(env.holder) : null,
      holders: env.holders.map(entry),
      waiting: env.queue.map(entry),
      overlap: env.overlap,
      sentence: env.sentence,
      readAt: board.generatedAt,
    },
  }, { headers: noStore });
}
