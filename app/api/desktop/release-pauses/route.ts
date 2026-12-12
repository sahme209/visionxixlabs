/**
 * POST /api/desktop/release-pauses  { runId, decision: "continue" | "abort", note }
 *      Answers the manual step a deploy release is paused at, from the desktop app's Needs you. The same rules as the
 *      cockpit apply (lib/deployProcess/releaseStore.ts `answerPause`): the step's responsible group, else owners and
 *      admins; never the person who started the run unless the step allows it; a note of what was checked. Continue
 *      starts the next part through the governed deploy, so every gate runs again; Stop cancels the run and never
 *      undoes steps already run. Desktop sessions only. Docs: docs/product/deploy-processes.md (Releases and lifecycles).
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { answerPause } from "@/lib/deployProcess/releaseStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, message?: string) => NextResponse.json({ ok: false, error, ...(message ? { message } : {}) }, { status, headers: noStore });
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function isMissingTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2021";
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requireWorkspaceMembership: true, route: "POST /api/desktop/release-pauses", allowApiKey: false });
  if (!session || !session.role || !session.userId) return fail("desktop_session_required", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const decision = body?.decision === "abort" ? "abort" : body?.decision === "continue" ? "continue" : null;
  if (!body || typeof body.runId !== "string" || !ID_RE.test(body.runId) || !decision) return fail("invalid_payload", 400);
  // One press, one answer: the app sends its own key; a missing one gets a fresh key (never a shared one).
  const idempotencyKey = (request.headers.get("idempotency-key") ?? "").slice(0, 120) || randomUUID();
  try {
    const r = await answerPause({ organizationId: String(session.organizationId), userId: String(session.userId), runId: body.runId, decision, note: typeof body.note === "string" ? body.note : "", idempotencyKey });
    // The next part didn't start (an approval, a freeze, a gate): the governed deploy's own answer says why, and the run waits at the same pause.
    if ("passthrough" in r) return r.passthrough;
    if (!r.ok) return fail(r.error, r.status, r.message);
    const deploy = await r.response.clone().json().catch(() => null) as { data?: { status?: unknown } } | null;
    const status = deploy?.data?.status;
    return NextResponse.json({ ok: true, data: { runId: r.runId, outcome: decision === "abort" ? "stopped" : status === "succeeded" ? "finished" : "next_part_started" } }, { headers: noStore });
  } catch (error) {
    return fail(isMissingTable(error) ? "releases_not_installed" : "deploy_releases_unavailable", 503);
  }
}
