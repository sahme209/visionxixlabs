/**
 * Runbook runs.
 *   GET                                   the latest 50 runs (members)
 *   POST { key, environment, reason }     ask to run an executable runbook (owners, admins, operators)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { listRunbookRuns, startRunbookRun } from "@/lib/releaseops/runbookRuns";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  try {
    return NextResponse.json({ ok: true, data: { runs: await listRunbookRuns(String(c.organizationId)), userId: String(c.userId), canDecide: c.roles.some((r) => ["owner", "admin", "operator"].includes(r)), canRun: c.roles.some((r) => ["owner", "admin", "operator"].includes(r)) } }, { headers: noStore });
  } catch {
    return fail("runbook_runs_unavailable", 503);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  const body = await request.json().catch(() => null) as { key?: unknown; environment?: unknown; reason?: unknown; changeTicket?: unknown } | null;
  if (typeof body?.key !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(body.key) || typeof body.environment !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(body.environment) || typeof body.reason !== "string") return fail("invalid_payload", 400);
  try {
    const r = await startRunbookRun({ organizationId: String(c.organizationId), userId: String(c.userId), roles: c.roles, key: body.key, environment: body.environment, reason: body.reason, changeTicket: typeof body.changeTicket === "string" ? body.changeTicket.trim().slice(0, 40) || null : null });
    return r.ok ? NextResponse.json({ ok: true, data: r.data }, { status: 201, headers: noStore }) : fail(r.error, r.status);
  } catch {
    return fail("runbook_runs_unavailable", 503);
  }
}
