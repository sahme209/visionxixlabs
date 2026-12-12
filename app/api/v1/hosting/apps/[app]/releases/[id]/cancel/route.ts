/**
 * POST /api/v1/hosting/apps/{app}/releases/{id}/cancel   { note? }
 * Cancels a release that is still in progress (queued, building, downloading its image or starting), as
 * `vxl host cancel` does. The version serving now keeps serving; the server stops the release at its next step
 * (a build already running finishes first, and nothing it built starts). {app} is the app's slug or id.
 *
 * Auth: Bearer API key with an explicit `deploy:request` (or `deploy:*`) scope, owned by a member who can deploy.
 * Audited as hosting.deploy_cancelled with the key's owner. Cancelling never starts, approves or rolls back anything.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { resolveHostingApp } from "@/lib/hosting/hostingApiStore";
import { cancelRollout } from "@/lib/hosting/hostingStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<string, number> = { app_not_found: 404, release_not_found: 404, rollout_not_found: 404, not_in_progress: 409, rollout_changed: 409 };
const MESSAGE: Record<string, string> = {
  not_in_progress: "That release already finished (live, failed, replaced or cancelled), so there is nothing to cancel.",
  rollout_changed: "The release moved on while you asked. Look at it again with vxl host inspect.",
};

export async function POST(req: NextRequest, { params }: { params: Promise<{ app: string; id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "POST /api/v1/hosting/apps/{app}/releases/{id}/cancel");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const raw = await readJson(req, 2 * 1024);
  if (raw instanceof NextResponse) return raw;
  const body = (raw.value && typeof raw.value === "object" ? raw.value : {}) as Record<string, unknown>;
  const { app, id } = await params;
  try {
    const found = await resolveHostingApp(auth.organizationId, app);
    if (!found) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    const result = await cancelRollout({ organizationId: auth.organizationId, userId: actor.actor.userId }, found.id, id, body.note);
    if (!result.ok) {
      const error = result.error === "rollout_not_found" ? "release_not_found" : result.error;
      return NextResponse.json({ ok: false, error, ...(MESSAGE[error] ? { message: MESSAGE[error] } : {}) }, { status: STATUS[error] ?? 400, headers: noStore });
    }
    return NextResponse.json({ ok: true, data: { releaseId: id, state: "cancelled", effect: result.effect } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
