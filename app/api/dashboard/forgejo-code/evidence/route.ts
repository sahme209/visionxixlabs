/**
 * GET /api/dashboard/forgejo-code/evidence?repository=owner/name&number=N&format=md|json
 *
 * Downloads the change record for one V19 Code pull request: identity,
 * commits, reviews against the head commit, V19's merge check, code owners,
 * risk flags, V19 approvals and the V19 activity on it, with a SHA-256
 * digest of the JSON body. Any workspace member can download it; each
 * download is written to the audit trail.
 */

import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { exportChangeRecord } from "@/lib/integrations/forgejo/forgejoWorkspace";
import { ERROR_STATUS, REPOSITORY, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || ctx.roles.length === 0) return reply(401, { ok: false, error: "auth_required" });
  const params = req.nextUrl.searchParams;
  const repository = (params.get("repository") ?? "").trim();
  const number = Number(params.get("number"));
  const format = params.get("format") === "json" ? "json" : "md";
  if (!REPOSITORY.test(repository) || !Number.isInteger(number) || number < 1) return reply(400, { ok: false, error: "invalid_payload" });
  const [owner, name] = repository.split("/");
  try {
    const result = await exportChangeRecord({
      organizationId: ctx.organizationId,
      userId: String(ctx.userId),
      userName: (ctx.displayName || ctx.email || "A V19 user").slice(0, 120),
      owner,
      name,
      number,
    });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    const { record } = result;
    return new NextResponse(format === "json" ? record.json : record.markdown, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": format === "json" ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${record.fileName}.${format}"`,
        "X-V19-Record-Digest": record.digest,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
