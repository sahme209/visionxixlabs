/**
 * /api/dashboard/forgejo-connection/standby-copies — pull mirrors ("standby
 * copies") on the workspace's connected Forgejo / Gitea server, each with a
 * freshness verdict from the pure standbyCopy kernel.
 *
 * GET only, read-only on the Forgejo server (it only refreshes V19's own
 * "last checked" time). Session-auth, owner/admin (same rule as
 * the connection itself). Never returns the token.
 */

import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { loadForgejoCredential, recordForgejoCheck } from "@/lib/integrations/forgejo/forgejoConnection";
import { listForgejoMirrors } from "@/lib/integrations/forgejo/forgejoServer";
import { assessStandbyCopy, describeStandbyCopy } from "@/lib/integrations/forgejo/standbyCopy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number, data: object) => NextResponse.json(data, { status, headers });

export async function GET(req: Request) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId) return reply(401, { ok: false, error: "auth_required" });
  if (!ctx.roles.some((role) => role === "owner" || role === "admin")) return reply(403, { ok: false, error: "connection_manager_required" });

  let credential;
  try {
    credential = await loadForgejoCredential(ctx.organizationId);
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
  if (!credential) return reply(200, { ok: true, data: { connected: false, copies: [] } });

  try {
    const mirrors = await listForgejoMirrors(credential, { signal: AbortSignal.any([req.signal, AbortSignal.timeout(15_000)]) });
    await recordForgejoCheck(ctx.organizationId, "ok");
    const now = new Date();
    const copies = mirrors.map((mirror) => {
      const assessment = assessStandbyCopy({ mirrorUpdatedAt: mirror.mirrorUpdatedAt, mirrorInterval: mirror.mirrorInterval, now });
      return {
        fullName: mirror.fullName,
        htmlUrl: mirror.htmlUrl,
        originalUrl: mirror.originalUrl,
        state: assessment.state,
        ageMinutes: assessment.ageMinutes,
        intervalMinutes: assessment.intervalMinutes,
        summary: describeStandbyCopy(assessment),
      };
    });
    return reply(200, { ok: true, data: { connected: true, copies } });
  } catch (error) {
    const code = error instanceof Error && error.message === "forgejo_auth_failed" ? "forgejo_auth_failed" : "forgejo_api_failed";
    if (code === "forgejo_auth_failed") await recordForgejoCheck(ctx.organizationId, "auth_failed");
    return reply(502, { ok: false, error: code });
  }
}
