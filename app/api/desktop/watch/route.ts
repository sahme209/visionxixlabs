/**
 * GET  /api/desktop/watch   V19 Watch services whose live release is failing or degraded, for the desktop "Needs you"
 *                           list, the top-bar bell and the background alert. Healthy and "not enough data yet" are left out.
 * POST /api/desktop/watch   { action: "roll_back", serviceId }  Roll the service back to its previous release now, as the
 *                           person clicking: the same governed rollback as Deployments → Rollback (deploy rights, approvals,
 *                           change tickets, freezes and blocked releases all still apply; the emergency bypass never does).
 *                           Once per live release, shared with the cockpit's Watch board and automatic rollback.
 * Services and checks are set up in the cockpit (/control/watch). Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { createCurrentGithubWriteGuard } from "@/lib/desktop/currentGithubWriteAuthority";
import { runGovernedRollback } from "@/lib/releaseops/governedRollback";
import { rollBackNow, watchAttention, type Rollback } from "@/lib/watch/watchStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A rollback waits for the governed rollback (up to 55 s).
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/watch", allowApiKey: false });
  if (!session) return fail("desktop_session_required", 401);
  try {
    return NextResponse.json({ ok: true, data: { services: await watchAttention(String(session.organizationId)) } }, { headers: noStore });
  } catch {
    return fail("watch_unavailable", 503);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read", route: "POST /api/desktop/watch", allowApiKey: false, requiredCapability: "deploy:execute",
  });
  if (!session) return fail("desktop_session_required", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.action !== "roll_back" || typeof body.serviceId !== "string") return fail("invalid_payload", 400);
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  // The person clicking is the deployer; their desktop session is checked again by the write guard.
  const rollback: Rollback = async ({ executionId, idempotencyKey }) => {
    const inner = new Request("https://v19.internal/api/desktop/watch/rollback", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
      signal: AbortSignal.timeout(55_000),
      body: JSON.stringify({ executionId }),
    }) as unknown as NextRequest;
    const res = await runGovernedRollback(inner, { organizationId, userId, source: "desktop" }, () => createCurrentGithubWriteGuard(request, session, prisma, "deployment_dispatch"));
    const out = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { execution?: { id?: unknown } | null } } | null;
    const id = typeof out?.data?.execution?.id === "string" ? out.data.execution.id : null;
    if (out?.ok) return { outcome: "rollback_started", detail: null, rollbackExecutionId: id };
    const error = typeof out?.error === "string" ? out.error.slice(0, 80) : `http_${res.status}`;
    return { outcome: error === "deploy_approval_required" ? "rollback_waiting_approval" : "rollback_refused", detail: error, rollbackExecutionId: id };
  };
  try {
    const r = await rollBackNow({ organizationId, userId }, body.serviceId, rollback);
    return r.ok ? NextResponse.json({ ok: true, data: { outcome: r.outcome, detail: r.detail, rollbackExecutionId: r.rollbackExecutionId } }, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 409);
  } catch {
    return fail("watch_unavailable", 503);
  }
}
