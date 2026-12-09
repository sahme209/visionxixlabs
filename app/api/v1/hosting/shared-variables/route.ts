/**
 * GET /api/v1/hosting/shared-variables — the workspace's shared variables (`vxl host shared ls`): one plain value kept
 * once and linked to many V19 Hosting apps, with the apps it is linked to and the apps whose own variable of the same
 * name hides it. Auth: Bearer API key with `hosting:read`.
 *
 * POST /api/v1/hosting/shared-variables — add or change one (`vxl host shared add`).
 *   Body: { key, value, environment?: "<slug|id|name>" | "*" | "preview", apps: ["<slug|id>", ...], plain?: boolean }
 *   Adding again with the same key and environment replaces its value and apps.
 * DELETE /api/v1/hosting/shared-variables?key=KEY&environment=<slug|id|name>|*|preview — remove one (`vxl host shared rm`).
 *
 * Auth for both: `hosting:variables`, and the key must belong to a current owner or admin. A credential-looking name
 * or value is refused (`looks_like_secret`) unless `plain: true`: V19 Secrets is where credentials belong. An app's own
 * variable of the same name always wins. A change applies to each linked app from its next deploy. Audited without the
 * value; the value is never echoed back by POST.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { removeSharedVariable, saveSharedVariable, sharedVariablesView } from "@/lib/hosting/hostingSharedVariablesStore";
import { SHARED_VARIABLE_STATUS } from "@/lib/hosting/hostingSharedVariables";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });

const DETAIL: Record<string, string> = {
  looks_like_secret: "This looks like a credential. Shared variables are stored and shown as plain text; put it in V19 Secrets instead, or send plain: true (vxl host shared add --plain) if it really is not secret.",
  scope_invalid: "Name one environment by its slug, * for every environment, or preview for every preview.",
  app_invalid: "Name the apps by slug, as vxl host apps lists them.",
  shared_variable_not_found: "No shared variable with that name is set for that environment.",
  changed_elsewhere: "Someone else saved this shared variable at the same moment. Run the command again.",
};

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/shared-variables");
  if (auth instanceof NextResponse) return auth;
  try {
    const view = await sharedVariablesView(auth.organizationId);
    const slugOf = new Map(view.apps.map((a) => [a.id, a.slug]));
    return json({ ok: true, data: { variables: view.variables.map((v) => ({
      key: v.key, value: v.value, environment: v.scope, environmentName: v.scopeName,
      apps: v.apps.map((a) => a.slug), overriddenIn: v.overriddenIn.map((a) => slugOf.get(a.id) ?? a.id), updatedAt: v.updatedAt,
    })) } });
  } catch {
    return json({ ok: false, error: "hosting_unavailable" }, 503);
  }
}

async function writer(req: NextRequest, route: string) {
  const auth = await changeApiAuth(req, "hosting:variables", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return json({ ok: false, error: "api_key_owner_unavailable" }, 503);
  if (!owner || !["owner", "admin"].includes(owner.role)) return json({ ok: false, error: "hosting_admin_only", message: "Only a key owned by a workspace owner or admin can change shared variables." }, 403);
  return { organizationId: auth.organizationId, actor: { userId: owner.userId, apiKeyId: auth.apiKeyId } };
}

const refuse = (error: string) => json({ ok: false, error, ...(DETAIL[error] ? { message: DETAIL[error] } : {}) }, SHARED_VARIABLE_STATUS[error] ?? 422);

export async function POST(req: NextRequest): Promise<NextResponse> {
  const w = await writer(req, "POST /api/v1/hosting/shared-variables");
  if (w instanceof NextResponse) return w;
  const body = await readJson(req, 16 * 1024);
  if (body instanceof NextResponse) return body;
  const b = (body.value && typeof body.value === "object" ? body.value : {}) as Record<string, unknown>;
  if (typeof b.key !== "string" || !b.key.trim()) return json({ ok: false, error: "key_required" }, 422);
  if (typeof b.value !== "string") return json({ ok: false, error: "value_required" }, 422);
  if (!Array.isArray(b.apps) || !b.apps.length) return json({ ok: false, error: "apps_required", message: "Name at least one app to link it to." }, 422);
  const scope = typeof b.environment === "string" && b.environment.trim() ? b.environment.trim() : "*";
  try {
    // Same key and environment again replaces that one (the terminal has no ids).
    const r = await saveSharedVariable(w.organizationId, w.actor, { key: b.key, value: b.value, scope, appIds: b.apps, plain: b.plain === true, replace: true });
    if (!r.ok) return refuse(r.error);
    return json({ ok: true, data: { key: r.variable.key, environment: r.variable.scope, environmentName: r.variable.scopeName, apps: r.variable.apps.map((a) => a.slug), overriddenIn: r.variable.overriddenIn.map((a) => a.name), created: r.created, message: r.message } });
  } catch {
    return json({ ok: false, error: "hosting_unavailable" }, 503);
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const w = await writer(req, "DELETE /api/v1/hosting/shared-variables");
  if (w instanceof NextResponse) return w;
  const q = req.nextUrl.searchParams;
  const key = q.get("key")?.trim() ?? "";
  if (!key) return json({ ok: false, error: "key_required" }, 422);
  const scope = q.get("environment")?.trim() || "*";
  try {
    const r = await removeSharedVariable(w.organizationId, w.actor, { key, scope });
    if (!r.ok) return refuse(r.error);
    return json({ ok: true, data: { key, message: r.message } });
  } catch {
    return json({ ok: false, error: "hosting_unavailable" }, 503);
  }
}
