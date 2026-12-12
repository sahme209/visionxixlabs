/**
 * The setup guide's four steps for the paired desktop workspace: the same facts and summaries as
 * /control/setup, so Home and the cockpit always agree on what is done. 503 when the facts cannot
 * be read; a step is never reported done on a guess.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readFirstDeployFacts, readSetupDetails, readSignedUpAt } from "@/lib/onboarding/firstDeployFacts.server";
import { buildSetupGuide } from "@/lib/onboarding/setupGuide";
import { readMemberStart } from "@/lib/onboarding/memberStart.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/setup", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const viewer = session.userId ? String(session.userId) : null;
  const [facts, details] = await Promise.all([readFirstDeployFacts(organizationId, viewer), readSetupDetails(organizationId, viewer)]);
  if (!facts) return NextResponse.json({ ok: false, error: "setup_unavailable" }, { status: 503 });
  const guide = buildSetupGuide(facts, details);
  // Invited members (operator, approver, auditor) get their own first screen instead of the owner steps.
  const signedUpAt = await readSignedUpAt(organizationId);
  const member = await readMemberStart({ organizationId, userId: viewer, role: String(session.role ?? ""), setup: { done: guide.done, total: guide.total } }).catch(() => null);
  return NextResponse.json({
    ok: true,
    data: { steps: guide.steps.map((s) => ({ id: s.id, title: s.title, done: s.done, summary: s.summary })), done: guide.done, total: guide.total,
      // Members who joined as approvers and cannot approve Production yet; only an owner can let them.
      approverCandidates: details?.candidates ?? [], canLetApprove: session.role === "owner", member,
      // When the first owner joined, for "From sign-up to this deploy" on the first receipt. null when unread.
      signedUpAt },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
