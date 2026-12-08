/**
 * POST /api/desktop/approvers/production { userId }: the desktop setup step's "Let <name> approve
 * Production". Owners only; same change and audit as the cockpit route, run inside the Governance
 * configuration wrapper like every desktop configuration change.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { withUnenrolledConfigurationMutation } from "@/lib/desktop/configurationMutationRefusal";
import { prisma } from "@/lib/db";
import {
  USER_ID_RE, applyLetApproveProduction, auditLetApproveProduction, letApproveResult, type LetApproveOutcome,
} from "@/lib/onboarding/productionApprovers.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
type Tx = Parameters<typeof applyLetApproveProduction>[0];

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/approvers/production", allowApiKey: false, requiredCapability: "policy:manage" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  if (session.role !== "owner") return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  const body = (await request.json().catch(() => null)) as { userId?: unknown } | null;
  if (typeof body?.userId !== "string" || !USER_ID_RE.test(body.userId)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  const userId = body.userId;
  const organizationId = String(session.organizationId);
  const actorUserId = String(session.userId);
  let outcome: LetApproveOutcome;
  try {
    outcome = await withUnenrolledConfigurationMutation(prisma, { organizationId, userId: actorUserId, sessionId: String(session.id) }, request.signal, async () => {
      const current = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", allowApiKey: false, requiredCapability: "policy:manage", recordHeartbeat: false, route: "configuration mutation current authority" });
      if (!current || current.credentialKind !== "desktop_session" || current.id !== session.id || current.userId !== session.userId || current.organizationId !== session.organizationId || current.role !== "owner") throw Error("configuration_identity_changed");
    }, (tx) => applyLetApproveProduction(tx as unknown as Tx, { organizationId, actorUserId, userId }));
  } catch {
    return NextResponse.json({ ok: false, error: "governance_configuration_mutation_unavailable" }, { status: 409, headers: noStore });
  }
  if (!("error" in outcome)) await auditLetApproveProduction(outcome, { organizationId, actorUserId, source: "desktop" });
  const result = letApproveResult(outcome);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { groupName: result.groupName, approvers: result.approvers, changed: result.changed } }, { headers: noStore });
}
