/**
 * POST /api/v1/hosting/apps/{app}/deployments — deploy a folder to V19 Hosting (what `vxl host deploy` calls).
 * {app} is the app's slug or id. Body: the folder as a gzip'd tar without a top folder (Content-Type
 * application/gzip), at most 50 MB compressed and 200 MB unpacked. Optional header X-V19-Message: a label.
 *
 * The app's preview server builds it (Dockerfile or zero-config, like the app's other deployments) and runs it at
 * its own HTTPS address, with the earliest environment's plain variables and never secrets. The newest 5 folder
 * deployments per app keep running. Production still goes through Git and the deploy gates.
 *
 * Optional header Idempotency-Key (8–200 characters): a retry with the same key and the same folder returns the
 * first answer instead of building it twice; the same key with another folder or app is refused 422.
 *
 * Auth: Bearer API key with an explicit `deploy:request` (or `deploy:*`) scope, owned by a member who can deploy.
 * Returns 202 { ok, data: { id, url, status, ... } }; follow it with GET /api/v1/hosting/deployments/{id}.
 */
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { MAX_UPLOAD_BYTES } from "@/lib/hosting/hostingUploads";
import { cleanUploadMessage } from "@/lib/hosting/hostingUploads";
import { createUploadDeployment } from "@/lib/hosting/hostingUploadsStore";
import { idempotentRequest } from "@/lib/security/idempotentRequest";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const STATUS: Record<string, number> = { app_not_found: 404, uploads_need_server_builds: 409, no_preview_server: 409, upload_empty: 400, upload_too_large: 413, upload_not_gzip: 415, upload_not_tar: 415, hosting_unavailable: 503, worker_no_address: 409 };
const MESSAGE: Record<string, string> = {
  uploads_need_server_builds: "This app runs images built in CI. Folder deploys need an app that V19 builds on the server (Automatic or Dockerfile).",
  no_preview_server: "The app has no active preview server. Pick one under Hosting → the app → Settings.",
  worker_no_address: "This app runs as a background worker, which has no web address, so it has no folder deploys. Deploy it to an environment instead.",
  upload_too_large: "The folder is larger than 50 MB compressed (200 MB unpacked). Add a .v19ignore to leave out build output and dependencies.",
};

async function readLimited(req: NextRequest, max: number): Promise<Buffer | "too_large"> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > max) return "too_large";
  const reader = req.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel().catch(() => undefined); return "too_large"; }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "POST /api/v1/hosting/apps/{app}/deployments");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const { app } = await params;
  const body = await readLimited(req, MAX_UPLOAD_BYTES).catch(() => Buffer.alloc(0));
  if (body === "too_large") return NextResponse.json({ ok: false, error: "upload_too_large", message: MESSAGE.upload_too_large }, { status: 413, headers: noStore });
  const message = cleanUploadMessage(req.headers.get("x-v19-message"));
  // The folder itself is hashed, so a retried upload of the same bytes matches and another folder doesn't.
  const archiveSha256 = createHash("sha256").update(body).digest("hex");
  return idempotentRequest(req, { organizationId: auth.organizationId, routePath: "POST /api/v1/hosting/apps/{app}/deployments", body: { app, archiveSha256, message }, headers: noStore }, async () => {
    const result = await createUploadDeployment({ organizationId: auth.organizationId, appRef: app, gz: body, userId: actor.actor.userId, apiKeyId: auth.apiKeyId, message });
    if (!result.ok) return { status: STATUS[result.error] ?? 400, body: { ok: false, error: result.error, ...(MESSAGE[result.error] ? { message: MESSAGE[result.error] } : {}) } };
    return { status: 202, body: { ok: true, data: result.deployment } };
  });
}
