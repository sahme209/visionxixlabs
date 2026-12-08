/**
 * GET /api/v1/hosting/apps/{app}/env — what each environment of the app starts with, variable by variable: the plain
 * value and where it comes from (the environment, the app for all environments, the app for that environment), and
 * V19 secrets by name only (`secret: true`, value null). What `vxl host env ls` prints and `vxl host env pull` writes
 * to a local .env file. {app} is the slug or id. Environments are listed dev first.
 *
 * Auth: Bearer API key with `hosting:read`. Read-only; a secret's value never leaves V19 this way.
 *
 * POST /api/v1/hosting/apps/{app}/env — add or change one app variable (`vxl host env add`).
 *   Body: { key, value, environment: "<slug|id|name>" | "*", plain?: boolean }
 * DELETE /api/v1/hosting/apps/{app}/env?key=KEY&environment=<slug|id|name>|*  — remove one (`vxl host env rm`).
 *
 * Auth for both: `hosting:variables`, and the key must belong to a current owner or admin (the same people who can
 * change App variables in the cockpit). A credential-looking name or value is refused (`looks_like_secret`) unless
 * `plain: true`: V19 Secrets is where credentials belong. A change applies from the next deploy. Audited without the
 * value; the value is never echoed back.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { changeHostingVariable, hostingEnvVariables } from "@/lib/hosting/hostingApiStore";
import { VARIABLE_EDIT_STATUS } from "@/lib/hosting/hostingVariableEdit";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps/{app}/env");
  if (auth instanceof NextResponse) return auth;
  const { app } = await params;
  try {
    const result = await hostingEnvVariables(auth.organizationId, app);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { app: result.app, environments: result.environments, variables: result.variables } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });

const DETAIL: Record<string, string> = {
  looks_like_secret: "This looks like a credential. App variables are stored and shown as plain text; put it in V19 Secrets instead, or send plain: true (vxl host env add --plain) if it really is not secret.",
  environment_not_found: "That environment does not run this app. Use its slug from vxl host env ls, or * for every environment.",
  variable_not_found: "No app variable with that name is set there. Variables that come from the environment itself are changed in the environment's own settings.",
  changed_meanwhile: "Someone else saved this app's variables at the same moment. Run the command again.",
};

async function writer(req: NextRequest, route: string) {
  const auth = await changeApiAuth(req, "hosting:variables", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return json({ ok: false, error: "api_key_owner_unavailable" }, 503);
  if (!owner || !["owner", "admin"].includes(owner.role)) return json({ ok: false, error: "hosting_admin_only", message: "Only a key owned by a workspace owner or admin can change app variables." }, 403);
  return { organizationId: auth.organizationId, actor: { userId: owner.userId, apiKeyId: auth.apiKeyId } };
}

function answer(result: Awaited<ReturnType<typeof changeHostingVariable>>) {
  if (!result.ok) {
    const status = (VARIABLE_EDIT_STATUS as Record<string, number>)[result.error] ?? 422;
    return json({ ok: false, error: result.error, ...(result.key ? { key: result.key } : {}), ...(DETAIL[result.error] ? { message: DETAIL[result.error] } : {}) }, status);
  }
  return json({ ok: true, data: { app: result.app, key: result.key, environment: result.environment, change: result.change, message: result.message } });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const w = await writer(req, "POST /api/v1/hosting/apps/{app}/env");
  if (w instanceof NextResponse) return w;
  const body = await readJson(req, 16 * 1024);
  if (body instanceof NextResponse) return body;
  const b = (body.value && typeof body.value === "object" ? body.value : {}) as Record<string, unknown>;
  if (typeof b.key !== "string" || !b.key.trim()) return json({ ok: false, error: "key_required" }, 422);
  if (typeof b.value !== "string") return json({ ok: false, error: "value_required", key: b.key }, 422);
  if (typeof b.environment !== "string" || !b.environment.trim()) return json({ ok: false, error: "environment_required", message: "Name one environment, or * for every environment." }, 422);
  const { app } = await params;
  try {
    return answer(await changeHostingVariable(w.organizationId, w.actor, app, { action: "set", key: b.key, value: b.value, environment: b.environment.trim(), plain: b.plain === true }));
  } catch {
    return json({ ok: false, error: "hosting_unavailable" }, 503);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const w = await writer(req, "DELETE /api/v1/hosting/apps/{app}/env");
  if (w instanceof NextResponse) return w;
  const key = req.nextUrl.searchParams.get("key")?.trim() ?? "";
  const environment = req.nextUrl.searchParams.get("environment")?.trim() ?? "";
  if (!key) return json({ ok: false, error: "key_required" }, 422);
  if (!environment) return json({ ok: false, error: "environment_required", message: "Name one environment, or * for every environment." }, 422);
  const { app } = await params;
  try {
    return answer(await changeHostingVariable(w.organizationId, w.actor, app, { action: "remove", key, environment }));
  } catch {
    return json({ ok: false, error: "hosting_unavailable" }, 503);
  }
}
