/**
 * GET /api/v1/hosting/apps/{app}/releases?environment=&limit= — the app's releases, newest first: where each stands
 * (live, rolling_out, building, failed, replaced, removed), its commit and title, who started it and its health next
 * to the release before (what `vxl host ls` prints). {app} and environment are slugs or ids; limit 1–50 (20).
 *
 * Auth: Bearer API key with `hosting:read`. Read-only.
 *
 * POST /api/v1/hosting/apps/{app}/releases — start a release, as `vxl host promote` and `vxl host redeploy` do.
 * Body: { to, from? } promotes the release live in `from` (default: the nearest environment below `to` that has one)
 *       { environment, ref? } deploys `ref` (default: the branch live there now) to `environment` again
 *       changeTicket? (V19-n or the environment's ticket system's id).
 * Header: Idempotency-Key (8–200 characters); retry with the same key once people approve.
 * A governed deploy as the key's owner: every gate a person meets in the cockpit applies, there is no emergency
 * bypass and the owner can't approve their own key's deploy. Rules in lib/hosting/hostingPromote.ts.
 * Auth: Bearer API key with an explicit `deploy:request` (or `deploy:*`) scope; `*` is not enough.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { parseLimit, parseRef, RELEASES_DEFAULT, RELEASES_MAX } from "@/lib/hosting/hostingApi";
import { listHostingReleases } from "@/lib/hosting/hostingApiStore";
import { readJson } from "@/lib/changes/apiAuth";
import { hasExplicitDeployScope } from "@/lib/desktop/apiKeyDeployAuthority";
import { releaseResponse, startHostingRelease } from "@/lib/hosting/hostingPromoteStore";
import type { ReleaseAsk } from "@/lib/hosting/hostingPromote";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps/{app}/releases");
  if (auth instanceof NextResponse) return auth;
  const { app } = await params;
  const q = req.nextUrl.searchParams;
  const envRaw = q.get("environment");
  const environment = envRaw ? parseRef(envRaw) : null;
  if (envRaw && !environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
  try {
    const result = await listHostingReleases(auth.organizationId, app, { environment, limit: parseLimit(q.get("limit"), RELEASES_DEFAULT, RELEASES_MAX) });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { app: result.app, releases: result.releases } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}

const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);

export async function POST(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "POST /api/v1/hosting/apps/{app}/releases");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const { app } = await params;
  const raw = await readJson(req, 4 * 1024);
  if (raw instanceof NextResponse) return raw;
  const body = (raw.value && typeof raw.value === "object" ? raw.value : {}) as Record<string, unknown>;
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) {
    return NextResponse.json({ ok: false, error: "idempotency_key_required", message: "Send an Idempotency-Key header (8 to 200 characters); reuse it to pick the deploy up after people approve." }, { status: 400, headers: noStore });
  }
  const to = str(body.to, 100);
  const environment = str(body.environment, 100);
  if (Boolean(to) === Boolean(environment)) {
    return NextResponse.json({ ok: false, error: "invalid_payload", message: "Send either `to` (promote) or `environment` (redeploy)." }, { status: 422, headers: noStore });
  }
  const ask: ReleaseAsk = to ? { kind: "promote", to, from: str(body.from, 100) } : { kind: "redeploy", environment: environment!, ref: str(body.ref, 250) };
  const changeTicket = str(body.changeTicket, 40) ?? undefined;
  try {
    const result = await startHostingRelease({ organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, appRef: app, ask, changeTicket, idempotencyKey, request: req });
    return releaseResponse(result, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
