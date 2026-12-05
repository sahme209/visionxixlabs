/**
 * GET  /api/v1/hosting/apps/{app}/canary — each environment of the app with its gradual-rollout setting and the
 *      release currently rolling out (share of traffic, step, and how it compares with the live version).
 * POST /api/v1/hosting/apps/{app}/canary   { environment, action: "promote" | "advance" | "rollback" }
 *      Act on that environment's running gradual rollout (what `vxl host canary` calls).
 * {app} is the app's slug or id; environment is the environment's slug or id.
 *
 * Auth: Bearer API key with `deploy:request`; POST needs it explicitly (or `deploy:*`),
 * owned by a member who can deploy. Every action is audited with the key's owner.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { canaryActionByEnvironment, canaryStatus } from "@/lib/hosting/hostingCanaryStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<string, number> = { app_not_found: 404, environment_not_found: 404, rollout_not_found: 404, canary_not_running: 409, canary_last_step: 409, canary_changed: 409, invalid_action: 400 };
const MESSAGE: Record<string, string> = {
  canary_not_running: "No release is rolling out gradually in that environment right now.",
  canary_last_step: "The release is on its last step; promote it to give it all traffic.",
  canary_changed: "The rollout moved on while you acted (a step ended, or it was promoted or rolled back). Check its status and try again.",
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "GET /api/v1/hosting/apps/{app}/canary");
  if (auth instanceof NextResponse) return auth;
  const { app } = await params;
  try {
    const data = await canaryStatus(auth.organizationId, app);
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "POST /api/v1/hosting/apps/{app}/canary");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const { app } = await params;
  try {
    const result = await canaryActionByEnvironment({ organizationId: auth.organizationId, userId: actor.actor.userId }, app, body?.environment, body?.action);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error, ...(MESSAGE[result.error] ? { message: MESSAGE[result.error] } : {}) }, { status: STATUS[result.error] ?? 400, headers: noStore });
    return NextResponse.json({ ok: true, data: { rolloutId: result.rolloutId, state: result.state, percent: result.percent } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
