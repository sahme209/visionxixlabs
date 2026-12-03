import { NextResponse, type NextRequest } from "next/server";
import { publicUrl } from "@/lib/http/publicUrl";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { isManualControl } from "@/lib/releaseops/progressiveRollout";
import { applyRolloutControl } from "@/lib/releaseops/rolloutControls";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST (form) — pause, resume, promote early or abort a live canary or blue-green rollout. Owners and
 * admins only. Fields: executionId, control (pause | resume | promote | abort). The workflow reads the
 * control at its next step. Redirects back to Services with the result.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const back = (result: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("rollout", result);
    url.hash = "rollouts";
    return NextResponse.redirect(url, 303);
  };
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const executionId = String(form.get("executionId") ?? "").trim();
  const control = form.get("control");
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(executionId) || !isManualControl(control)) return back("invalid");
  try {
    const r = await applyRolloutControl(prisma as never, { organizationId: String(c.organizationId), executionId, control, actorUserId: String(c.userId) });
    return back(r.ok ? r.control : r.error);
  } catch {
    return back("unavailable");
  }
}
