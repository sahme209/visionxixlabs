/**
 * POST /api/desktop/environments/rollback
 * Body: { executionId, changeTicket? }   Header: idempotency-key
 * Every rule lives in lib/releaseops/governedRollback.ts (shared with the cockpit).
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { createCurrentGithubWriteGuard } from "@/lib/desktop/currentGithubWriteAuthority";
import { runGovernedRollback } from "@/lib/releaseops/governedRollback";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/environments/rollback",
    allowApiKey: false,
    requiredCapability: "deploy:execute",
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  return runGovernedRollback(
    request,
    { organizationId: String(session.organizationId), userId: String(session.userId), source: "desktop" },
    () => createCurrentGithubWriteGuard(request, session, prisma, "deployment_dispatch"),
  );
}
