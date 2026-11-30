import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { isFlagEnabled, setFeatureFlag } from "@/lib/flags/featureFlagStore";
import { INCIDENT_AUTO_FREEZE } from "@/lib/releaseops/incidentAutoFreeze";
import { loadAppEnv } from "@/lib/config/env";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

/** GET/PUT the workspace's incident auto-freeze switch. Members read; owners and admins change it. */
async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const enabled = await isFlagEnabled({ organizationId: ctx.organizationId, key: INCIDENT_AUTO_FREEZE.flag });
  // The incident webhook is configured per V19 server for one workspace today; say whether it is this one.
  const env = loadAppEnv();
  const ownEndpoints = await prisma.workspaceIncidentWebhook.count({ where: { organizationId: ctx.organizationId, revokedAt: null } }).catch(() => 0);
  const webhookConnected = ownEndpoints > 0 || Boolean(env.incidentWebhookSecret && env.incidentWebhookProvider && env.incidentWebhookTenantId === ctx.organizationId);
  return NextResponse.json({ ok: true, data: { enabled, canEdit: ctx.isAdmin, webhookConnected, severities: INCIDENT_AUTO_FREEZE.severities, maxHours: INCIDENT_AUTO_FREEZE.maxHours, scope: INCIDENT_AUTO_FREEZE.scope } }, { headers: noStore });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const ctx = await member();
  if (!ctx) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  if (!ctx.isAdmin) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const body = await request.json().catch(() => null) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  try {
    const flag = await setFeatureFlag({ organizationId: ctx.organizationId, key: INCIDENT_AUTO_FREEZE.flag, enabled: body.enabled, updatedBy: ctx.userId, rationale: "Set from Overview" });
    return NextResponse.json({ ok: true, data: { enabled: flag.enabled } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "auto_freeze_unavailable" }, { status: 503 });
  }
}
